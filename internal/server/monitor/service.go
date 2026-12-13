// Package monitor schedules availability checks, executed either by the
// server itself or by agents, and tracks up/down state.
package monitor

import (
	"cmp"
	"context"
	"hash/fnv"
	"log/slog"
	"slices"
	"strconv"
	"sync"
	"time"

	"google.golang.org/protobuf/proto"

	"github.com/AxT-Team/ACAgent/internal/probe"
	"github.com/AxT-Team/ACAgent/internal/server/hub"
	"github.com/AxT-Team/ACAgent/internal/server/store"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

const (
	StateUp      = "up"
	StateDown    = "down"
	StatePending = "pending"
)

type Status struct {
	MonitorID int64                `json:"monitor_id"`
	State     string               `json:"state"`
	Since     int64                `json:"since"`
	Failures  int                  `json:"failures"`
	Last      *store.MonitorResult `json:"last"`
}

// TaskSource adds non-probe tasks (file scans, process watching) to the task
// list sent to an agent.
type TaskSource interface {
	AddTasks(agentID string, sync *pb.TaskSync)
}

type Service struct {
	store *store.Store
	hub   *hub.Hub
	guard *probe.Guard // limits monitors run by the server
	log   *slog.Logger

	mu       sync.Mutex
	ctx      context.Context
	monitors map[int64]*store.Monitor
	status   map[int64]*Status
	cancels  map[int64]context.CancelFunc
	sources  []TaskSource
}

func New(st *store.Store, h *hub.Hub, guard *probe.Guard, log *slog.Logger) *Service {
	return &Service{
		store:    st,
		hub:      h,
		guard:    guard,
		log:      log,
		monitors: map[int64]*store.Monitor{},
		status:   map[int64]*Status{},
		cancels:  map[int64]context.CancelFunc{},
	}
}

func (s *Service) Start(ctx context.Context) error {
	s.mu.Lock()
	s.ctx = ctx
	s.mu.Unlock()
	go s.pushWatcher(ctx)
	return s.Reload(ctx)
}

// Reload re-reads monitors, restarts server-side loops and pushes the new
// task list to all agents.
func (s *Service) Reload(ctx context.Context) error {
	list, err := s.store.ListMonitors(ctx)
	if err != nil {
		return err
	}

	s.mu.Lock()
	for _, cancel := range s.cancels {
		cancel()
	}
	s.cancels = map[int64]context.CancelFunc{}
	s.monitors = map[int64]*store.Monitor{}
	agents := map[string]bool{}
	for _, m := range list {
		s.monitors[m.ID] = m
		if _, ok := s.status[m.ID]; !ok {
			s.status[m.ID] = &Status{MonitorID: m.ID, State: StatePending, Since: time.Now().UnixMilli()}
		}
		if !m.Enabled || m.Type == "push" {
			continue
		}
		if m.Executor != "server" {
			agents[m.Executor] = true
			continue
		}
		loopCtx, cancel := context.WithCancel(s.ctx)
		s.cancels[m.ID] = cancel
		go s.serverLoop(loopCtx, m)
	}
	for id := range s.status {
		if _, ok := s.monitors[id]; !ok {
			delete(s.status, id)
		}
	}
	s.mu.Unlock()
	return s.Resync(ctx)
}

// ResetStatus forgets a monitor's last result and failure count, after its
// history was cleared; the next check sets the state again.
func (s *Service) ResetStatus(id int64) {
	s.mu.Lock()
	st, ok := s.status[id]
	if !ok {
		s.mu.Unlock()
		return
	}
	*st = Status{MonitorID: id, State: StatePending, Since: time.Now().UnixMilli()}
	snapshot := *st
	s.mu.Unlock()
	s.hub.Publish("monitor", snapshot)
}

// AddSource registers a provider of extra agent tasks. Call before Start.
func (s *Service) AddSource(src TaskSource) {
	s.mu.Lock()
	s.sources = append(s.sources, src)
	s.mu.Unlock()
}

// Resync pushes the current task list to every connected agent.
func (s *Service) Resync(ctx context.Context) error {
	all, err := s.store.ListAgents(ctx)
	if err != nil {
		return err
	}
	for _, a := range all {
		s.hub.Send(a.ID, &pb.Envelope{Body: &pb.Envelope_TaskSync{TaskSync: s.TasksFor(ctx, a.ID)}})
	}
	return nil
}

// TasksFor implements gateway.Tasks.
func (s *Service) TasksFor(_ context.Context, agentID string) *pb.TaskSync {
	s.mu.Lock()
	sync := &pb.TaskSync{}
	for _, m := range s.monitors {
		if !m.Enabled || m.Executor != agentID {
			continue
		}
		if task, err := ToTask(m); err == nil {
			sync.Tasks = append(sync.Tasks, task)
		}
	}
	sources := s.sources
	s.mu.Unlock()

	slices.SortFunc(sync.Tasks, func(a, b *pb.ProbeTask) int { return cmp.Compare(a.GetId(), b.GetId()) })
	for _, src := range sources {
		src.AddTasks(agentID, sync)
	}
	data, _ := proto.MarshalOptions{Deterministic: true}.Marshal(sync)
	h := fnv.New64a()
	_, _ = h.Write(data)
	sync.Version = h.Sum64()
	return sync
}

// RecordAgentResults implements gateway.Tasks.
func (s *Service) RecordAgentResults(ctx context.Context, agentID string, results []*pb.ProbeResult) {
	for _, r := range results {
		id, err := strconv.ParseInt(r.GetTaskId(), 10, 64)
		if err != nil {
			continue
		}
		s.mu.Lock()
		m, ok := s.monitors[id]
		s.mu.Unlock()
		if !ok || m.Executor != agentID {
			continue
		}
		s.record(ctx, m, store.MonitorResult{
			MonitorID: id, TS: r.GetTsUnixMs(), OK: r.GetOk(), LatencyMs: r.GetLatencyMs(),
			StatusCode: r.GetStatusCode(), CertExpire: r.GetCertExpireUnix(), Error: r.GetError(),
		})
	}
}

// RecordPush handles a push heartbeat.
func (s *Service) RecordPush(ctx context.Context, m *store.Monitor, ok bool, msg string) {
	s.record(ctx, m, store.MonitorResult{MonitorID: m.ID, TS: time.Now().UnixMilli(), OK: ok, Error: msg})
}

func (s *Service) Statuses() map[int64]Status {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make(map[int64]Status, len(s.status))
	for id, st := range s.status {
		out[id] = *st
	}
	return out
}

func (s *Service) Monitor(id int64) (*store.Monitor, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	m, ok := s.monitors[id]
	return m, ok
}

func (s *Service) serverLoop(ctx context.Context, m *store.Monitor) {
	task, err := ToTask(m)
	if err != nil {
		return
	}
	ticker := time.NewTicker(time.Duration(m.IntervalS) * time.Second)
	defer ticker.Stop()
	for {
		started := time.Now()
		r := probe.Run(ctx, task, s.guard)
		if ctx.Err() != nil {
			return
		}
		s.record(ctx, m, store.MonitorResult{
			MonitorID: m.ID, TS: started.UnixMilli(), OK: r.OK, LatencyMs: r.LatencyMs,
			StatusCode: r.StatusCode, CertExpire: r.CertExpireUnix, Error: r.Error,
		})
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (s *Service) pushWatcher(ctx context.Context) {
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
		var expired []*store.Monitor
		now := time.Now()
		s.mu.Lock()
		for id, m := range s.monitors {
			if m.Type != "push" || !m.Enabled {
				continue
			}
			st := s.status[id]
			last := st.Since
			if st.Last != nil {
				last = st.Last.TS
			}
			grace := time.Duration(m.IntervalS+m.TimeoutS) * time.Second
			if now.Sub(time.UnixMilli(last)) > grace {
				expired = append(expired, m)
			}
		}
		s.mu.Unlock()
		for _, m := range expired {
			s.RecordPush(ctx, m, false, "no heartbeat received")
		}
	}
}

func (s *Service) record(ctx context.Context, m *store.Monitor, r store.MonitorResult) {
	if err := s.store.InsertMonitorResult(ctx, r); err != nil {
		s.log.Error("insert monitor result", "monitor", m.ID, "err", err)
	}

	s.mu.Lock()
	st, ok := s.status[m.ID]
	if !ok {
		s.mu.Unlock()
		return
	}
	prev := st.State
	result := r
	st.Last = &result
	if r.OK {
		st.Failures = 0
		st.State = StateUp
	} else {
		st.Failures++
		if st.Failures > m.Retries {
			st.State = StateDown
		}
	}
	if st.State != prev {
		st.Since = r.TS
	}
	snapshot := *st
	s.mu.Unlock()

	s.hub.Publish("monitor", snapshot)
}
