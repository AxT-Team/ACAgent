// Package agent wires collectors, prober and transport together.
package agent

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/AxT-Team/ACAgent/internal/agent/buffer"
	"github.com/AxT-Team/ACAgent/internal/agent/collector"
	"github.com/AxT-Team/ACAgent/internal/agent/config"
	"github.com/AxT-Team/ACAgent/internal/agent/filewatch"
	"github.com/AxT-Team/ACAgent/internal/agent/plugins"
	"github.com/AxT-Team/ACAgent/internal/agent/prober"
	"github.com/AxT-Team/ACAgent/internal/agent/procwatch"
	"github.com/AxT-Team/ACAgent/internal/agent/transport"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

const (
	maxBoostInterval = 600 * time.Second
	probeBatchWait   = 2 * time.Second
	probeBatchSize   = 50
)

type Agent struct {
	cfg       *config.Config
	log       *slog.Logger
	version   string
	buf       *buffer.Buffer
	collector *collector.Collector
	prober    *prober.Scheduler
	files     *filewatch.Scheduler
	procs     *procwatch.Watcher
	plugins   *plugins.Manager

	mu            sync.Mutex
	interval      time.Duration
	boostUntil    time.Time
	intervalReset chan struct{}
}

func New(cfg *config.Config, version string, log *slog.Logger) *Agent {
	return &Agent{
		cfg:           cfg,
		log:           log,
		version:       version,
		buf:           buffer.New(cfg.Buffer.MaxItems, cfg.Buffer.MaxAge),
		collector:     collector.New(cfg.Collect),
		interval:      cfg.Report.Interval,
		intervalReset: make(chan struct{}, 1),
	}
}

func (a *Agent) Run(ctx context.Context) error {
	sched, err := prober.New(ctx, a.cfg.Probes, a.log.With("module", "prober"))
	if err != nil {
		return err
	}
	a.prober = sched
	a.files = filewatch.New(ctx, a.cfg.Deep.Files, a.log.With("module", "files"))
	a.procs = procwatch.New(a.cfg.Deep.Processes, a.log.With("module", "processes"))

	go a.collectLoop(ctx)
	go a.probeLoop(ctx)
	go a.fileLoop(ctx)
	go a.procs.Run(ctx)
	go a.processLoop(ctx)
	a.plugins = plugins.New(a.cfg.Plugins, a.cfg.Server, a.version, a.log.With("module", "plugins"))
	go a.plugins.Run(ctx)
	go a.pluginLoop(ctx)

	client := transport.New(a.cfg.Server, a.buf, a, a.version, a.log.With("module", "transport"))
	client.Run(ctx)
	return nil
}

func (a *Agent) collectLoop(ctx context.Context) {
	a.collector.Sample(ctx) // prime rate counters
	timer := time.NewTimer(a.currentInterval())
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-a.intervalReset:
		case <-timer.C:
			sample := a.collector.Sample(ctx)
			seq := a.buf.NextSeq()
			a.buf.Push(seq, &pb.Envelope{Body: &pb.Envelope_Metrics{Metrics: &pb.MetricsReport{
				Seq:          seq,
				Samples:      []*pb.MetricSample{sample},
				DroppedCount: a.buf.TakeDropped(),
			}}})
		}
		if !timer.Stop() {
			select {
			case <-timer.C:
			default:
			}
		}
		timer.Reset(a.currentInterval())
	}
}

func (a *Agent) probeLoop(ctx context.Context) {
	var batch []*pb.ProbeResult
	flush := time.NewTicker(probeBatchWait)
	defer flush.Stop()
	send := func() {
		if len(batch) == 0 {
			return
		}
		seq := a.buf.NextSeq()
		a.buf.Push(seq, &pb.Envelope{Body: &pb.Envelope_ProbeResults{ProbeResults: &pb.ProbeResults{
			Seq:     seq,
			Results: batch,
		}}})
		batch = nil
	}
	for {
		select {
		case <-ctx.Done():
			return
		case r := <-a.prober.Results():
			batch = append(batch, r)
			if len(batch) >= probeBatchSize {
				send()
			}
		case <-flush.C:
			send()
		}
	}
}

func (a *Agent) fileLoop(ctx context.Context) {
	var batch []*pb.FileReport
	flush := time.NewTicker(probeBatchWait)
	defer flush.Stop()
	send := func() {
		if len(batch) == 0 {
			return
		}
		seq := a.buf.NextSeq()
		a.buf.Push(seq, &pb.Envelope{Body: &pb.Envelope_FileReports{FileReports: &pb.FileReports{
			Seq:     seq,
			Reports: batch,
		}}})
		batch = nil
	}
	for {
		select {
		case <-ctx.Done():
			return
		case r := <-a.files.Results():
			batch = append(batch, r)
			if len(batch) >= probeBatchSize {
				send()
			}
		case <-flush.C:
			send()
		}
	}
}

func (a *Agent) processLoop(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case snap := <-a.procs.Snapshots():
			snap.Seq = a.buf.NextSeq()
			a.buf.Push(snap.Seq, &pb.Envelope{Body: &pb.Envelope_Processes{Processes: snap}})
		}
	}
}

func (a *Agent) pluginLoop(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case st := <-a.plugins.Status():
			st.Seq = a.buf.NextSeq()
			a.buf.Push(st.Seq, &pb.Envelope{Body: &pb.Envelope_PluginStatus{PluginStatus: st}})
		case rep := <-a.plugins.Reports():
			rep.Seq = a.buf.NextSeq()
			a.buf.Push(rep.Seq, &pb.Envelope{Body: &pb.Envelope_PluginReport{PluginReport: rep}})
		}
	}
}

// features tells the server which deep monitoring items are enabled
// locally, so the panel can explain missing data.
func (a *Agent) features() *pb.AgentFeatures {
	d := a.cfg.Deep
	f := &pb.AgentFeatures{
		Files:          d.Files.Enabled,
		Processes:      d.Processes.Enabled,
		ProcessCmdline: d.Processes.Enabled && d.Processes.IncludeCmdline,
		Plugins:        a.cfg.Plugins.Enabled,
	}
	if d.Files.Enabled {
		f.FileRoots = d.Files.AllowPaths
	}
	return f
}

func (a *Agent) currentInterval() time.Duration {
	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.boostUntil.IsZero() && time.Now().After(a.boostUntil) {
		a.interval = a.cfg.Report.Interval
		a.boostUntil = time.Time{}
	}
	return a.interval
}

// HelloInfo implements transport.Handler.
func (a *Agent) HelloInfo() *pb.Hello {
	info := a.collector.HostInfo(context.Background())
	info.Features = a.features()
	return &pb.Hello{
		TasksVersion: a.prober.Version(),
		HostInfo:     info,
	}
}

func (a *Agent) OnHelloAck(ack *pb.HelloAck) {
	drift := time.Duration(ack.GetServerTimeUnixMs()-time.Now().UnixMilli()) * time.Millisecond
	if drift > 30*time.Second || drift < -30*time.Second {
		a.log.Warn("clock drift detected", "drift", drift)
	}
}

func (a *Agent) OnTaskSync(sync *pb.TaskSync) {
	a.prober.Sync(sync)
	a.files.Sync(sync.GetFileTasks())
	a.procs.SetWatch(sync.GetProcessWatch())
	a.plugins.Sync(sync.GetPlugins())
}

func (a *Agent) OnSetReportInterval(m *pb.SetReportInterval) {
	interval := time.Duration(m.GetIntervalS()) * time.Second
	duration := time.Duration(m.GetDurationS()) * time.Second
	if interval < time.Second || interval > time.Minute {
		return
	}
	duration = min(duration, maxBoostInterval)

	a.mu.Lock()
	if duration == 0 {
		a.interval = a.cfg.Report.Interval
		a.boostUntil = time.Time{}
	} else {
		a.interval = interval
		a.boostUntil = time.Now().Add(duration)
	}
	a.mu.Unlock()

	select {
	case a.intervalReset <- struct{}{}:
	default:
	}
}
