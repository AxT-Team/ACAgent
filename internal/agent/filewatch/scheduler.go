// Package filewatch runs the file size tasks pushed by the server, subject
// to the local deep.files configuration. Scans run one at a time so they
// never compete with each other for disk I/O.
package filewatch

import (
	"bytes"
	"context"
	"log/slog"
	"math/rand/v2"
	"sync"
	"time"

	"google.golang.org/protobuf/proto"

	"github.com/AxT-Team/ACAgent/internal/agent/config"
	"github.com/AxT-Team/ACAgent/internal/filescan"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

const maxFirstDelay = 15 * time.Second

type running struct {
	cancel context.CancelFunc
	hash   []byte
}

type Scheduler struct {
	ctx   context.Context
	cfg   config.DeepFiles
	opt   filescan.Options
	out   chan *pb.FileReport
	log   *slog.Logger
	slot  chan struct{}
	mu    sync.Mutex
	tasks map[string]*running
}

func New(ctx context.Context, cfg config.DeepFiles, log *slog.Logger) *Scheduler {
	return &Scheduler{
		ctx:   ctx,
		cfg:   cfg,
		opt:   filescan.Options{Roots: cfg.AllowPaths, Deny: cfg.DenyPaths, MaxEntries: cfg.MaxEntries},
		out:   make(chan *pb.FileReport, 64),
		log:   log,
		slot:  make(chan struct{}, 1),
		tasks: map[string]*running{},
	}
}

// Results streams finished scans.
func (s *Scheduler) Results() <-chan *pb.FileReport {
	return s.out
}

// Sync replaces the full task set. Unchanged tasks keep their schedule.
func (s *Scheduler) Sync(tasks []*pb.FileTask) {
	s.mu.Lock()
	defer s.mu.Unlock()

	wanted := map[string]*pb.FileTask{}
	for _, t := range tasks {
		if len(wanted) >= s.cfg.MaxTasks {
			s.log.Warn("file task limit reached, ignoring extra tasks", "max", s.cfg.MaxTasks)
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
		if !s.cfg.Enabled {
			s.emit(filescan.Result{Error: filescan.ErrRejected}.ToProto(id, time.Now()))
			continue
		}
		hash, _ := proto.MarshalOptions{Deterministic: true}.Marshal(task)
		if r, ok := s.tasks[id]; ok {
			if bytes.Equal(r.hash, hash) {
				continue
			}
			r.cancel()
			delete(s.tasks, id)
		}
		if err := filescan.Validate(task); err != nil {
			s.emit(filescan.Result{Error: filescan.ErrInvalid}.ToProto(id, time.Now()))
			continue
		}
		ctx, cancel := context.WithCancel(s.ctx)
		s.tasks[id] = &running{cancel: cancel, hash: hash}
		go s.loop(ctx, task)
	}
	if len(wanted) > 0 || len(s.tasks) > 0 {
		s.log.Info("file tasks synced", "count", len(s.tasks), "enabled", s.cfg.Enabled)
	}
}

func (s *Scheduler) loop(ctx context.Context, task *pb.FileTask) {
	interval := time.Duration(task.GetIntervalS()) * time.Second
	timer := time.NewTimer(time.Duration(rand.Int64N(int64(min(interval/4, maxFirstDelay)) + 1)))
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		select {
		case <-ctx.Done():
			return
		case s.slot <- struct{}{}:
		}
		started := time.Now()
		result := filescan.Scan(ctx, task, s.opt)
		<-s.slot
		if ctx.Err() != nil {
			return
		}
		s.emit(result.ToProto(task.GetId(), started))
		timer.Reset(interval)
	}
}

func (s *Scheduler) emit(r *pb.FileReport) {
	select {
	case s.out <- r:
	default:
		s.log.Warn("file report channel full, dropping report", "task", r.GetTaskId())
	}
}
