// Package files turns file watches into agent tasks and evaluates the size
// reports agents send back against each watch's limits.
package files

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/AxT-Team/ACAgent/internal/filescan"
	"github.com/AxT-Team/ACAgent/internal/server/store"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

const (
	StateOK      = "ok"
	StateBreach  = "breach"
	StateError   = "error"
	StatePending = "pending"

	TopN          = 5
	growthWindow  = time.Hour
	minGrowthSpan = 30 * time.Minute
	maxErrorLen   = 64
)

type TopFile struct {
	Path  string `json:"path"`
	Size  uint64 `json:"size"`
	MTime int64  `json:"mtime"`
}

// Status is the latest state of one watch on one host.
type Status struct {
	WatchID    int64             `json:"watch_id"`
	AgentID    string            `json:"agent_id"`
	State      string            `json:"state"`
	Since      int64             `json:"since"`
	Last       *store.FileResult `json:"last"`
	Top        []TopFile         `json:"top"`
	Denied     uint32            `json:"denied"`
	DurationMs uint32            `json:"duration_ms"`
	Growth     *int64            `json:"growth"` // bytes per hour, nil when unknown
	Breaches   []string          `json:"breaches"`
}

type key struct {
	watch int64
	agent string
}

type Service struct {
	store *store.Store
	log   *slog.Logger

	mu      sync.Mutex
	watches map[int64]*store.FileWatch
	status  map[key]*Status
	resync  func(context.Context) error
}

func New(st *store.Store, log *slog.Logger) *Service {
	return &Service{store: st, log: log, watches: map[int64]*store.FileWatch{}, status: map[key]*Status{}}
}

// SetResync sets the function that pushes task lists to agents.
func (s *Service) SetResync(f func(context.Context) error) {
	s.resync = f
}

// Start loads watches and restores the last known state of each one from
// the stored results; top files arrive with the next report.
func (s *Service) Start(ctx context.Context) error {
	if err := s.Reload(ctx); err != nil {
		return err
	}
	latest, err := s.store.LatestFileResults(ctx)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, r := range latest {
		w, ok := s.watches[r.WatchID]
		if !ok || !Covers(w, r.AgentID) {
			continue
		}
		res := r
		st := &Status{WatchID: r.WatchID, AgentID: r.AgentID, Since: r.TS, Last: &res, Top: []TopFile{}, Breaches: []string{}}
		if r.OK {
			st.Breaches = breaches(w.Limits, r, nil, nil)
		}
		st.State = stateOf(&res, st.Breaches)
		s.status[key{r.WatchID, r.AgentID}] = st
	}
	return nil
}

// Covers reports whether a watch applies to the host.
func Covers(w *store.FileWatch, agentID string) bool {
	return len(w.Agents) == 0 || slices.Contains(w.Agents, agentID)
}

// Reload re-reads watches, drops stale state and pushes new task lists.
func (s *Service) Reload(ctx context.Context) error {
	list, err := s.store.ListFileWatches(ctx)
	if err != nil {
		return err
	}
	s.mu.Lock()
	s.watches = map[int64]*store.FileWatch{}
	for _, w := range list {
		s.watches[w.ID] = w
	}
	for k, st := range s.status {
		w, ok := s.watches[k.watch]
		if !ok || !Covers(w, k.agent) {
			delete(s.status, k)
			continue
		}
		// limits may have changed
		if st.Last != nil && st.Last.OK {
			st.Breaches = breaches(w.Limits, *st.Last, st.Top, st.Growth)
			s.setState(st, stateOf(st.Last, st.Breaches), time.Now().UnixMilli())
		}
	}
	s.mu.Unlock()
	if s.resync != nil {
		return s.resync(ctx)
	}
	return nil
}

func (s *Service) Watches() []*store.FileWatch {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]*store.FileWatch, 0, len(s.watches))
	for _, w := range s.watches {
		out = append(out, w)
	}
	slices.SortFunc(out, func(a, b *store.FileWatch) int { return int(a.ID - b.ID) })
	return out
}

// Status returns the state of a watch on a host, pending when nothing has
// been reported yet.
func (s *Service) Status(watchID int64, agentID string) Status {
	s.mu.Lock()
	defer s.mu.Unlock()
	if st, ok := s.status[key{watchID, agentID}]; ok {
		out := *st
		return out
	}
	return Status{WatchID: watchID, AgentID: agentID, State: StatePending, Top: []TopFile{}, Breaches: []string{}}
}

// AddTasks implements monitor.TaskSource.
func (s *Service) AddTasks(agentID string, sync *pb.TaskSync) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ids := make([]int64, 0, len(s.watches))
	for id, w := range s.watches {
		if w.Enabled && Covers(w, agentID) {
			ids = append(ids, id)
		}
	}
	slices.Sort(ids)
	for _, id := range ids {
		sync.FileTasks = append(sync.FileTasks, ToTask(s.watches[id]))
	}
}

func ToTask(w *store.FileWatch) *pb.FileTask {
	return &pb.FileTask{
		Id:        strconv.FormatInt(w.ID, 10),
		IntervalS: w.IntervalS,
		TimeoutS:  w.TimeoutS,
		Path:      w.Path,
		Patterns:  w.Patterns,
		Exclude:   w.Exclude,
		MaxDepth:  w.MaxDepth,
		MinAgeS:   w.MinAgeS,
		TopN:      TopN,
	}
}

// Record stores reports from an agent. Reports for watches that do not
// apply to the agent are ignored.
func (s *Service) Record(ctx context.Context, agentID string, reports []*pb.FileReport) {
	for _, r := range reports {
		id, err := strconv.ParseInt(r.GetTaskId(), 10, 64)
		if err != nil {
			continue
		}
		s.mu.Lock()
		w, ok := s.watches[id]
		s.mu.Unlock()
		if !ok || !Covers(w, agentID) {
			continue
		}
		s.record(ctx, w, agentID, r)
	}
}

func (s *Service) record(ctx context.Context, w *store.FileWatch, agentID string, r *pb.FileReport) {
	res := store.FileResult{
		WatchID: w.ID, AgentID: agentID, TS: r.GetTsUnixMs(), OK: r.GetOk(),
		TotalBytes: r.GetTotalBytes(), FileCount: r.GetFileCount(), DirCount: r.GetDirCount(),
		Truncated: r.GetTruncated(), Error: filescan.CleanName(r.GetError()),
	}
	if len(res.Error) > maxErrorLen {
		res.Error = res.Error[:maxErrorLen]
	}
	if now := time.Now().UnixMilli(); res.TS <= 0 || res.TS > now+time.Minute.Milliseconds() {
		res.TS = now
	}
	top := []TopFile{}
	for _, f := range r.GetTopFiles() {
		if len(top) == filescan.MaxTopN {
			break
		}
		top = append(top, TopFile{Path: filescan.CleanName(f.GetPath()), Size: f.GetSize(), MTime: f.GetMtimeUnix()})
		res.LargestBytes = max(res.LargestBytes, f.GetSize())
	}

	var growth *int64
	if res.OK && !res.Truncated {
		old, found, err := s.store.OldestFileResultSince(ctx, w.ID, agentID, res.TS-growthWindow.Milliseconds())
		if err == nil && found && res.TS-old.TS >= minGrowthSpan.Milliseconds() {
			g := (int64(res.TotalBytes) - int64(old.TotalBytes)) * growthWindow.Milliseconds() / (res.TS - old.TS)
			growth = &g
		}
	}
	if err := s.store.InsertFileResult(ctx, res); err != nil {
		s.log.Error("insert file result", "watch", w.ID, "err", err)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	k := key{w.ID, agentID}
	st, ok := s.status[k]
	if !ok {
		st = &Status{WatchID: w.ID, AgentID: agentID, State: StatePending, Since: res.TS}
		s.status[k] = st
	}
	st.Last = &res
	st.Top = top
	st.Denied = r.GetDeniedCount()
	st.DurationMs = r.GetDurationMs()
	st.Growth = growth
	st.Breaches = []string{}
	if res.OK {
		st.Breaches = breaches(w.Limits, res, top, growth)
	}
	s.setState(st, stateOf(&res, st.Breaches), res.TS)
}

func (s *Service) setState(st *Status, state string, ts int64) {
	if st.State != state {
		st.State = state
		st.Since = ts
	}
}

func stateOf(r *store.FileResult, breaches []string) string {
	switch {
	case !r.OK:
		return StateError
	case len(breaches) > 0:
		return StateBreach
	default:
		return StateOK
	}
}

// breaches lists the limits a result exceeds, in words.
func breaches(l store.FileLimits, r store.FileResult, top []TopFile, growth *int64) []string {
	out := []string{}
	if l.TotalBytes != nil && r.TotalBytes > *l.TotalBytes {
		out = append(out, fmt.Sprintf("总大小 %s 超过 %s", FormatBytes(r.TotalBytes), FormatBytes(*l.TotalBytes)))
	}
	if l.FileCount != nil && r.FileCount > *l.FileCount {
		out = append(out, fmt.Sprintf("文件数 %d 超过 %d", r.FileCount, *l.FileCount))
	}
	if l.LargestBytes != nil && r.LargestBytes > *l.LargestBytes {
		msg := fmt.Sprintf("单个文件 %s 超过 %s", FormatBytes(r.LargestBytes), FormatBytes(*l.LargestBytes))
		if len(top) > 0 {
			msg += "（" + top[0].Path + "）"
		}
		out = append(out, msg)
	}
	if l.GrowthBytes != nil && growth != nil && *growth > int64(*l.GrowthBytes) {
		out = append(out, fmt.Sprintf("每小时增长 %s 超过 %s", FormatBytes(uint64(max(*growth, 0))), FormatBytes(*l.GrowthBytes)))
	}
	return out
}

// FormatBytes renders a size with binary units, like the web UI.
func FormatBytes(n uint64) string {
	const unit = 1024
	if n < unit {
		return fmt.Sprintf("%d B", n)
	}
	units := []string{"KB", "MB", "GB", "TB", "PB"}
	v := float64(n) / unit
	i := 0
	for v >= unit && i < len(units)-1 {
		v /= unit
		i++
	}
	return fmt.Sprintf("%.1f %s", v, units[i])
}
