// Package procwatch periodically lists running processes for acserver,
// subject to the local deep.processes configuration. It only reads process
// information; it has no way to signal, stop or attach to a process.
package procwatch

import (
	"context"
	"log/slog"
	"os/user"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/shirou/gopsutil/v4/process"

	"github.com/AxT-Team/ACAgent/internal/agent/config"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

const (
	maxInterval   = time.Hour
	primeDelay    = 5 * time.Second
	maxGroups     = 600
	maxNameLen    = 128
	maxPathLen    = 512
	maxCmdlineLen = 256
	deletedMark   = " (deleted)"
)

type cpuSample struct {
	created int64
	total   float64
	at      time.Time
}

type Watcher struct {
	cfg config.DeepProcesses
	log *slog.Logger
	out chan *pb.ProcessSnapshot

	mu       sync.Mutex
	interval time.Duration
	changed  chan struct{}

	prev  map[int32]cpuSample
	users map[string]string
}

func New(cfg config.DeepProcesses, log *slog.Logger) *Watcher {
	return &Watcher{
		cfg:     cfg,
		log:     log,
		out:     make(chan *pb.ProcessSnapshot, 4),
		changed: make(chan struct{}, 1),
		users:   map[string]string{},
	}
}

// Snapshots streams process lists.
func (w *Watcher) Snapshots() <-chan *pb.ProcessSnapshot {
	return w.out
}

// SetWatch applies the interval requested by the server. A nil watch stops
// collection; the local min_interval is a floor the server cannot lower.
func (w *Watcher) SetWatch(watch *pb.ProcessWatch) {
	if !w.cfg.Enabled {
		return
	}
	var d time.Duration
	if s := watch.GetIntervalS(); s > 0 {
		d = min(max(time.Duration(s)*time.Second, w.cfg.MinInterval), maxInterval)
	}
	w.mu.Lock()
	same := d == w.interval
	w.interval = d
	w.mu.Unlock()
	if same {
		return
	}
	w.log.Info("process watch updated", "interval", d)
	select {
	case w.changed <- struct{}{}:
	default:
	}
}

func (w *Watcher) currentInterval() time.Duration {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.interval
}

func (w *Watcher) Run(ctx context.Context) {
	if !w.cfg.Enabled {
		return
	}
	timer := time.NewTimer(time.Hour)
	timer.Stop()
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-w.changed:
			interval := w.currentInterval()
			switch {
			case interval == 0:
				timer.Stop()
				w.prev = nil
			case w.prev == nil:
				// prime the CPU counters so the first report has real usage
				w.snapshot(ctx)
				timer.Reset(primeDelay)
			default:
				timer.Reset(interval)
			}
		case <-timer.C:
			interval := w.currentInterval()
			if interval == 0 {
				continue
			}
			if snap := w.snapshot(ctx); snap != nil {
				select {
				case w.out <- snap:
				default:
					w.log.Warn("process snapshot channel full, dropping snapshot")
				}
			}
			timer.Reset(interval)
		}
	}
}

type proc struct {
	pid, ppid int32
	name      string
	exe       string
	deleted   bool
	user      string
	cpu       float64
	rss       uint64
	created   int64
	cmdline   string
}

func (w *Watcher) snapshot(ctx context.Context) *pb.ProcessSnapshot {
	list, err := process.ProcessesWithContext(ctx)
	if err != nil {
		w.log.Warn("list processes", "err", err)
		return nil
	}
	now := time.Now()
	next := make(map[int32]cpuSample, len(list))
	procs := make([]proc, 0, len(list))
	names := make(map[int32]string, len(list))

	for _, p := range list {
		if ctx.Err() != nil {
			return nil
		}
		ppid, _ := p.PpidWithContext(ctx)
		if skip(p.Pid, ppid) {
			continue
		}
		pr := proc{pid: p.Pid, ppid: ppid}
		pr.name, _ = p.NameWithContext(ctx)
		pr.created, _ = p.CreateTimeWithContext(ctx)

		// argv is needed for the executable fallback; it is only reported
		// when include_cmdline is set
		args, _ := p.CmdlineSliceWithContext(ctx)
		pr.exe, pr.deleted = executable(ctx, p, args)
		if pr.name == "" && pr.exe == "" {
			// exited while being read; nothing identifies it
			if alive, err := p.IsRunningWithContext(ctx); err == nil && !alive {
				continue
			}
		}
		pr.user = w.username(ctx, p)
		if mi, err := p.MemoryInfoWithContext(ctx); err == nil {
			pr.rss = mi.RSS
		}
		if t, err := p.TimesWithContext(ctx); err == nil {
			total := t.User + t.System
			if last, ok := w.prev[p.Pid]; ok && last.created == pr.created {
				if secs := now.Sub(last.at).Seconds(); secs > 0 && total >= last.total {
					pr.cpu = (total - last.total) / secs * 100
				}
			}
			next[p.Pid] = cpuSample{created: pr.created, total: total, at: now}
		}
		if w.cfg.IncludeCmdline {
			pr.cmdline = clean(Redact(args), maxCmdlineLen)
		}
		names[p.Pid] = pr.name
		procs = append(procs, pr)
	}
	w.prev = next
	return group(procs, names, now)
}

// group merges instances of the same program run by the same user.
func group(procs []proc, names map[int32]string, now time.Time) *pb.ProcessSnapshot {
	byKey := map[string]*pb.ProcessGroup{}
	newest := map[string]int64{}
	for _, p := range procs {
		id := p.exe
		if id == "" {
			id = p.name
		}
		key := id + "\x00" + p.user
		g, ok := byKey[key]
		if !ok {
			g = &pb.ProcessGroup{Name: clean(p.name, maxNameLen), Exe: clean(p.exe, maxPathLen), User: clean(p.user, maxNameLen)}
			byKey[key] = g
		}
		g.Count++
		g.CpuPercent += float32(p.cpu)
		g.Rss += p.rss
		g.ExeDeleted = g.ExeDeleted || p.deleted
		if !ok || p.created > newest[key] {
			newest[key] = p.created
			g.Pid, g.Ppid, g.StartUnixMs = p.pid, p.ppid, p.created
			g.Parent = clean(names[p.ppid], maxNameLen)
			g.Cmdline = p.cmdline
		}
	}

	groups := make([]*pb.ProcessGroup, 0, len(byKey))
	for _, g := range byKey {
		groups = append(groups, g)
	}
	sort.Slice(groups, func(i, j int) bool {
		if groups[i].CpuPercent != groups[j].CpuPercent {
			return groups[i].CpuPercent > groups[j].CpuPercent
		}
		return groups[i].Rss > groups[j].Rss
	})
	snap := &pb.ProcessSnapshot{TsUnixMs: now.UnixMilli(), Total: uint32(len(procs))}
	if len(groups) > maxGroups {
		groups = groups[:maxGroups]
		snap.Truncated = true
	}
	snap.Groups = groups
	return snap
}

// skip drops the idle pseudo-process and Linux kernel threads, which are
// children of kthreadd (pid 2) and have no executable.
func skip(pid, ppid int32) bool {
	if pid == 0 {
		return true
	}
	return runtime.GOOS == "linux" && (pid == 2 || ppid == 2)
}

// executable returns the binary path. Without permission to read another
// user's /proc/<pid>/exe it falls back to an absolute argv[0].
func executable(ctx context.Context, p *process.Process, args []string) (string, bool) {
	exe, err := p.ExeWithContext(ctx)
	if err != nil || exe == "" {
		if len(args) > 0 && filepath.IsAbs(args[0]) {
			return args[0], false
		}
		return "", false
	}
	if trimmed, ok := strings.CutSuffix(exe, deletedMark); ok {
		return trimmed, true
	}
	return exe, false
}

func (w *Watcher) username(ctx context.Context, p *process.Process) string {
	if runtime.GOOS == "windows" {
		name, _ := p.UsernameWithContext(ctx)
		return name
	}
	uids, err := p.UidsWithContext(ctx)
	if err != nil || len(uids) == 0 {
		return ""
	}
	uid := strconv.FormatUint(uint64(uids[min(1, len(uids)-1)]), 10) // effective uid
	if name, ok := w.users[uid]; ok {
		return name
	}
	name := uid
	if u, err := user.LookupId(uid); err == nil {
		name = u.Username
	}
	w.users[uid] = name
	return name
}
