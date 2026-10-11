// Package prober runs the probe tasks pushed by the server, subject to the
// local probes configuration.
package prober

import (
	"bytes"
	"context"
	"log/slog"
	"math/rand/v2"
	"sync"
	"time"

	"google.golang.org/protobuf/proto"

	"github.com/AxT-Team/ACAgent/internal/agent/config"
	"github.com/AxT-Team/ACAgent/internal/probe"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

type running struct {
	cancel context.CancelFunc
	hash   []byte
}

type Scheduler struct {
	ctx     context.Context
	cfg     config.Probes
	guard   *probe.Guard
	out     chan *pb.ProbeResult
	log     *slog.Logger
	mu      sync.Mutex
	tasks   map[string]*running
	version uint64
}

func New(ctx context.Context, cfg config.Probes, log *slog.Logger) (*Scheduler, error) {
	guard, err := probe.NewGuard(cfg.DenyCIDRs)
	if err != nil {
		return nil, err
	}
	return &Scheduler{
		ctx:   ctx,
		cfg:   cfg,
		guard: guard,
		out:   make(chan *pb.ProbeResult, 256),
		log:   log,
		tasks: map[string]*running{},
	}, nil
}

// Results streams finished probe results.
func (s *Scheduler) Results() <-chan *pb.ProbeResult {
	return s.out
}

func (s *Scheduler) Version() uint64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.version
}

// Sync replaces the full task set. Unchanged tasks keep running.
func (s *Scheduler) Sync(sync *pb.TaskSync) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.version = sync.GetVersion()

	wanted := map[string]*pb.ProbeTask{}
	for _, t := range sync.GetTasks() {
		if len(wanted) >= s.cfg.MaxTasks {
			s.log.Warn("probe task limit reached, ignoring extra tasks", "max", s.cfg.MaxTasks)
			break
		}
		wanted[t.GetId()] = t
	}

	for id, r := range s.tasks {
		if _, ok := wanted[id]; !ok {
			r.cancel()
			delete(s.tasks, id)
		}
	}

	for id, task := range wanted {
		if !s.cfg.IsEnabled() {
			s.emit(probe.Result{Error: "rejected_by_agent"}.ToProto(id, time.Now()))
			continue
		}
		hash, _ := proto.MarshalOptions{Deterministic: true}.Marshal(task)
		if r, ok := s.tasks[id]; ok {
			if bytes.Equal(r.hash, hash) {
				continue
			}
			r.cancel()
		}
		if err := probe.Validate(task); err != nil {
			s.emit(probe.Result{Error: "invalid task: " + err.Error()}.ToProto(id, time.Now()))
			continue
		}
		ctx, cancel := context.WithCancel(s.ctx)
		s.tasks[id] = &running{cancel: cancel, hash: hash}
		go s.loop(ctx, task)
	}
	s.log.Info("probe tasks synced", "version", s.version, "count", len(s.tasks))
}

func (s *Scheduler) loop(ctx context.Context, task *pb.ProbeTask) {
	interval := time.Duration(task.GetIntervalS()) * time.Second
	jitter := time.Duration(rand.Int64N(int64(interval / 4)))

	timer := time.NewTimer(jitter)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		started := time.Now()
		result := probe.Run(ctx, task, s.guard)
		if ctx.Err() != nil {
			return
		}
		s.emit(result.ToProto(task.GetId(), started))
		timer.Reset(interval)
	}
}

func (s *Scheduler) emit(r *pb.ProbeResult) {
	select {
	case s.out <- r:
	default:
		s.log.Warn("probe result channel full, dropping result", "task", r.GetTaskId())
	}
}
