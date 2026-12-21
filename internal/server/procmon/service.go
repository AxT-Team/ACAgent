// Package procmon compares the process lists agents report against a
// whitelist and records new or suspicious programs and processes with
// sustained high resource usage. It only observes; nothing here can act on
// a process.
package procmon

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/AxT-Team/ACAgent/internal/filescan"
	"github.com/AxT-Team/ACAgent/internal/server/store"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

const (
	KindNew     = "new"
	KindTemp    = "temp_exec"
	KindDeleted = "deleted_exe"
	KindCPU     = "high_cpu"
	KindMem     = "high_mem"

	settingKey = "processes"
	maxGroups  = 1000
)

// Suspicious kinds stay open until someone handles them; usage kinds end
// on their own when usage drops.
func Suspicious(kind string) bool {
	return kind == KindNew || kind == KindTemp || kind == KindDeleted
}

// Group is a reported process group with the server's verdict.
type Group struct {
	Key        string   `json:"key"`
	Name       string   `json:"name"`
	Exe        string   `json:"exe"`
	ExeDeleted bool     `json:"exe_deleted"`
	User       string   `json:"user"`
	Count      uint32   `json:"count"`
	CPU        float64  `json:"cpu"`
	RSS        uint64   `json:"rss"`
	MemPct     float64  `json:"mem_pct"`
	PID        int32    `json:"pid"`
	PPID       int32    `json:"ppid"`
	Parent     string   `json:"parent"`
	Start      int64    `json:"start"`
	Cmdline    string   `json:"cmdline"`
	Allowed    bool     `json:"allowed"`
	Flags      []string `json:"flags"`
}

type Snapshot struct {
	AgentID   string  `json:"agent_id"`
	TS        int64   `json:"ts"`
	Total     uint32  `json:"total"`
	Truncated bool    `json:"truncated"`
	Groups    []Group `json:"groups"`
}

type Service struct {
	store *store.Store
	log   *slog.Logger

	mu        sync.Mutex
	cfg       Config
	rules     []*store.ProcessRule
	baselines map[string]int64
	latest    map[string]*Snapshot
	open      map[string][]*store.ProcessEvent // events still running or not handled
	over      map[string]map[string]int        // agent -> kind+key -> consecutive reports
	resync    func(context.Context) error
}

func New(st *store.Store, log *slog.Logger) *Service {
	return &Service{
		store:     st,
		log:       log,
		cfg:       DefaultConfig(),
		baselines: map[string]int64{},
		latest:    map[string]*Snapshot{},
		open:      map[string][]*store.ProcessEvent{},
		over:      map[string]map[string]int{},
	}
}

func (s *Service) SetResync(f func(context.Context) error) {
	s.resync = f
}

func (s *Service) Start(ctx context.Context) error {
	if raw, err := s.store.Setting(ctx, settingKey); err == nil {
		cfg := DefaultConfig()
		if json.Unmarshal(raw, &cfg) == nil && cfg.Validate() == nil {
			s.cfg = cfg
		}
	} else if !errors.Is(err, store.ErrNotFound) {
		return err
	}
	if err := s.reloadRules(ctx); err != nil {
		return err
	}
	baselines, err := s.store.ProcessBaselines(ctx)
	if err != nil {
		return err
	}
	events, err := s.store.OpenProcessEvents(ctx)
	if err != nil {
		return err
	}
	s.mu.Lock()
	s.baselines = baselines
	for _, e := range events {
		if stillOpen(e) {
			s.open[e.AgentID] = append(s.open[e.AgentID], e)
		}
	}
	s.mu.Unlock()
	return nil
}

// stillOpen reports whether an event belongs in the in-memory open set:
// it is running, or it is suspicious and nobody has handled it yet.
func stillOpen(e *store.ProcessEvent) bool {
	return e.Active || (Suspicious(e.Kind) && e.HandledAt == 0)
}

func (s *Service) reloadRules(ctx context.Context) error {
	rules, err := s.store.ListProcessRules(ctx)
	if err != nil {
		return err
	}
	s.mu.Lock()
	s.rules = rules
	s.mu.Unlock()
	return nil
}

func (s *Service) Config() Config {
	s.mu.Lock()
	defer s.mu.Unlock()
	cfg := s.cfg
	cfg.Agents = slices.Clone(cfg.Agents)
	cfg.TempDirs = slices.Clone(cfg.TempDirs)
	return cfg
}

func (s *Service) SetConfig(ctx context.Context, cfg Config) error {
	if err := cfg.Validate(); err != nil {
		return err
	}
	raw, _ := json.Marshal(cfg)
	if err := s.store.SetSetting(ctx, settingKey, raw); err != nil {
		return err
	}
	s.mu.Lock()
	s.cfg = cfg
	s.mu.Unlock()
	if s.resync != nil {
		return s.resync(ctx)
	}
	return nil
}

// Covers reports whether process monitoring is requested for the host.
func (c Config) Covers(agentID string) bool {
	return c.Enabled && (len(c.Agents) == 0 || slices.Contains(c.Agents, agentID))
}

// AddTasks implements monitor.TaskSource.
func (s *Service) AddTasks(agentID string, sync *pb.TaskSync) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cfg.Covers(agentID) {
		sync.ProcessWatch = &pb.ProcessWatch{IntervalS: s.cfg.IntervalS}
	}
}

// Record evaluates a snapshot from an agent.
func (s *Service) Record(ctx context.Context, agentID string, memTotal uint64, snap *pb.ProcessSnapshot) {
	now := time.Now().UnixMilli()
	ts := snap.GetTsUnixMs()
	if ts <= 0 || ts > now+time.Minute.Milliseconds() {
		ts = now
	}
	out := &Snapshot{AgentID: agentID, TS: ts, Total: snap.GetTotal(), Truncated: snap.GetTruncated()}
	for _, g := range snap.GetGroups() {
		if len(out.Groups) == maxGroups {
			out.Truncated = true
			break
		}
		out.Groups = append(out.Groups, fromProto(g, memTotal))
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.cfg.Covers(agentID) {
		return
	}
	if _, ok := s.baselines[agentID]; !ok && s.cfg.AutoBaseline {
		if err := s.saveBaselineLocked(ctx, agentID, out); err != nil {
			s.log.Error("auto baseline", "agent", agentID, "err", err)
		} else {
			s.log.Info("process baseline created from first report", "agent", agentID, "groups", len(out.Groups))
		}
	}
	s.updateUsageLocked(agentID, out)
	s.flagLocked(agentID, out)
	s.latest[agentID] = out
	s.reconcileLocked(ctx, agentID, out, ts)
}

func fromProto(g *pb.ProcessGroup, memTotal uint64) Group {
	out := Group{
		Name:       filescan.CleanName(g.GetName()),
		Exe:        filescan.CleanName(g.GetExe()),
		ExeDeleted: g.GetExeDeleted(),
		User:       filescan.CleanName(g.GetUser()),
		Count:      g.GetCount(),
		CPU:        float64(g.GetCpuPercent()),
		RSS:        g.GetRss(),
		PID:        g.GetPid(),
		PPID:       g.GetPpid(),
		Parent:     filescan.CleanName(g.GetParent()),
		Start:      g.GetStartUnixMs(),
		Cmdline:    filescan.CleanName(g.GetCmdline()),
		Flags:      []string{},
	}
	if memTotal > 0 {
		out.MemPct = float64(out.RSS) / float64(memTotal) * 100
	}
	out.Key = groupKey(&out)
	return out
}

func (s *Service) updateUsageLocked(agentID string, snap *Snapshot) {
	counts := map[string]int{}
	prev := s.over[agentID]
	for i := range snap.Groups {
		g := &snap.Groups[i]
		if s.cfg.CPUPercent > 0 && g.CPU > s.cfg.CPUPercent {
			counts[KindCPU+g.Key] = prev[KindCPU+g.Key] + 1
		}
		if s.cfg.MemPercent > 0 && g.MemPct > s.cfg.MemPercent {
			counts[KindMem+g.Key] = prev[KindMem+g.Key] + 1
		}
	}
	s.over[agentID] = counts
}

// flagLocked sets Allowed and Flags on every group of a snapshot.
// Suspicious flags are ordered from strongest to weakest.
func (s *Service) flagLocked(agentID string, snap *Snapshot) {
	_, baselined := s.baselines[agentID]
	counts := s.over[agentID]
	for i := range snap.Groups {
		g := &snap.Groups[i]
		g.Allowed = allowed(s.rules, agentID, g)
		g.Flags = []string{}
		if !g.Allowed {
			if s.cfg.DetectDeleted && g.ExeDeleted {
				g.Flags = append(g.Flags, KindDeleted)
			}
			if s.cfg.DetectTemp && inTempDir(g.Exe, s.cfg.TempDirs) {
				g.Flags = append(g.Flags, KindTemp)
			}
			// a process the agent could not name cannot be whitelisted
			if s.cfg.DetectNew && baselined && identity(g) != "" {
				g.Flags = append(g.Flags, KindNew)
			}
		}
		if counts[KindCPU+g.Key] >= s.cfg.Sustain {
			g.Flags = append(g.Flags, KindCPU)
		}
		if counts[KindMem+g.Key] >= s.cfg.Sustain {
			g.Flags = append(g.Flags, KindMem)
		}
	}
}

// reconcileLocked opens, refreshes and ends events to match the flags of
// the latest snapshot.
func (s *Service) reconcileLocked(ctx context.Context, agentID string, snap *Snapshot, ts int64) {
	byKey := map[string]*store.ProcessEvent{}
	for _, e := range s.open[agentID] {
		byKey[e.Kind+e.Key] = e
	}
	seen := map[string]bool{}
	for i := range snap.Groups {
		g := &snap.Groups[i]
		suspicious := false
		for _, kind := range g.Flags {
			// one suspicious event per program, for its strongest reason
			if Suspicious(kind) {
				if suspicious {
					continue
				}
				suspicious = true
			}
			k := kind + g.Key
			seen[k] = true
			value := g.CPU
			if kind == KindMem {
				value = g.MemPct
			}
			if e, ok := byKey[k]; ok {
				e.PID, e.Parent, e.Cmdline, e.LastSeen, e.Active = g.PID, g.Parent, g.Cmdline, ts, true
				if !Suspicious(kind) {
					e.Value = max(e.Value, value)
				}
				if err := s.store.UpdateProcessEvent(ctx, e); err != nil {
					s.log.Error("update process event", "err", err)
				}
				continue
			}
			e := &store.ProcessEvent{
				AgentID: agentID, Kind: kind, Key: g.Key, Name: g.Name, Exe: g.Exe, User: g.User,
				PID: g.PID, Parent: g.Parent, Cmdline: g.Cmdline, Value: value,
				FirstSeen: ts, LastSeen: ts, Active: true,
			}
			if err := s.store.InsertProcessEvent(ctx, e); err != nil {
				s.log.Error("insert process event", "err", err)
				continue
			}
			byKey[k] = e
			s.open[agentID] = append(s.open[agentID], e)
			s.log.Info("process event", "agent", agentID, "kind", kind, "name", g.Name, "exe", g.Exe, "user", g.User)
		}
	}

	keep := s.open[agentID][:0]
	for _, e := range s.open[agentID] {
		if !seen[e.Kind+e.Key] && e.Active {
			e.Active = false
			if err := s.store.UpdateProcessEvent(ctx, e); err != nil {
				s.log.Error("update process event", "err", err)
			}
		}
		if stillOpen(e) {
			keep = append(keep, e)
		}
	}
	s.open[agentID] = keep
}

// Snapshot returns the latest process list of a host, re-evaluated against
// the current whitelist.
func (s *Service) Snapshot(agentID string) (*Snapshot, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	snap, ok := s.latest[agentID]
	if !ok {
		return nil, false
	}
	out := *snap
	out.Groups = slices.Clone(snap.Groups)
	s.flagLocked(agentID, &out)
	return &out, true
}

// HostSummary describes process monitoring on one host.
type HostSummary struct {
	AgentID    string `json:"agent_id"`
	Covered    bool   `json:"covered"`
	LastReport int64  `json:"last_report"`
	Total      uint32 `json:"total"`
	Groups     int    `json:"groups"`
	BaselineAt int64  `json:"baseline_at"`
	Rules      int    `json:"rules"`
	Suspicious int    `json:"suspicious"`
	HighUsage  int    `json:"high_usage"`
}

func (s *Service) Summary(agentID string) HostSummary {
	s.mu.Lock()
	defer s.mu.Unlock()
	h := HostSummary{AgentID: agentID, Covered: s.cfg.Covers(agentID), BaselineAt: s.baselines[agentID]}
	if snap, ok := s.latest[agentID]; ok {
		h.LastReport, h.Total, h.Groups = snap.TS, snap.Total, len(snap.Groups)
	}
	for _, r := range s.rules {
		if r.AgentID == agentID {
			h.Rules++
		}
	}
	for _, e := range s.open[agentID] {
		switch {
		case Suspicious(e.Kind) && e.HandledAt == 0:
			h.Suspicious++
		case !Suspicious(e.Kind) && e.Active:
			h.HighUsage++
		}
	}
	return h
}

// OpenEvents returns copies of a host's events that are running or not yet
// handled.
func (s *Service) OpenEvents(agentID string) []store.ProcessEvent {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]store.ProcessEvent, 0, len(s.open[agentID]))
	for _, e := range s.open[agentID] {
		out = append(out, *e)
	}
	return out
}

// SaveBaseline whitelists every program in the host's latest snapshot,
// except ones that look suspicious on their own (deleted executable or run
// from a temporary directory). With replace, the host's previous snapshot
// entries are removed first; manual entries are always kept.
func (s *Service) SaveBaseline(ctx context.Context, agentID string, replace bool) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	snap, ok := s.latest[agentID]
	if !ok {
		return 0, store.ErrNotFound
	}
	if replace {
		if err := s.store.ClearSnapshotRules(ctx, agentID); err != nil {
			return 0, err
		}
	}
	if err := s.saveBaselineLocked(ctx, agentID, snap); err != nil {
		return 0, err
	}
	n := 0
	for _, r := range s.rules {
		if r.AgentID == agentID {
			n++
		}
	}
	return n, s.handleAllowedLocked(ctx)
}

func (s *Service) saveBaselineLocked(ctx context.Context, agentID string, snap *Snapshot) error {
	rules := []*store.ProcessRule{}
	for i := range snap.Groups {
		g := &snap.Groups[i]
		if g.ExeDeleted || inTempDir(g.Exe, s.cfg.TempDirs) || identity(g) == "" {
			continue
		}
		rules = append(rules, ruleFor(g, agentID, "snapshot"))
	}
	if _, err := s.store.AddProcessRules(ctx, rules); err != nil {
		return err
	}
	at := time.Now().UnixMilli()
	if err := s.store.SetProcessBaseline(ctx, agentID, at); err != nil {
		return err
	}
	s.baselines[agentID] = at
	list, err := s.store.ListProcessRules(ctx)
	if err != nil {
		return err
	}
	s.rules = list
	return nil
}

// AddRule adds a whitelist entry and handles open events it now covers.
func (s *Service) AddRule(ctx context.Context, r *store.ProcessRule) error {
	if err := ValidateRule(r); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.store.AddProcessRules(ctx, []*store.ProcessRule{r}); err != nil {
		return err
	}
	list, err := s.store.ListProcessRules(ctx)
	if err != nil {
		return err
	}
	s.rules = list
	return s.handleAllowedLocked(ctx)
}

func (s *Service) DeleteRule(ctx context.Context, id int64) error {
	if err := s.store.DeleteProcessRule(ctx, id); err != nil {
		return err
	}
	return s.reloadRules(ctx)
}

func (s *Service) Rules() []*store.ProcessRule {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.rules)
}

// ErrUnidentified is returned when whitelisting a process whose name and
// executable the agent could not read.
var ErrUnidentified = errors.New("无法读取这个进程的名称和路径，不能加入白名单，请标记为已处理")

// AllowEvent whitelists the program of an event, for its host or for every
// host, and handles the event.
func (s *Service) AllowEvent(ctx context.Context, id int64, allHosts bool) error {
	e, err := s.store.GetProcessEvent(ctx, id)
	if err != nil {
		return err
	}
	g := &Group{Name: e.Name, Exe: e.Exe, User: e.User}
	if identity(g) == "" {
		return ErrUnidentified
	}
	scope := e.AgentID
	if allHosts {
		scope = ""
	}
	r := ruleFor(g, scope, "manual")
	r.Note = "从进程记录加入"
	if err := s.AddRule(ctx, r); err != nil {
		return err
	}
	return s.Handle(ctx, e.AgentID, []int64{id})
}

// Handle marks events handled; with no ids, every unhandled event of the
// host (or of all hosts when agentID is empty).
func (s *Service) Handle(ctx context.Context, agentID string, ids []int64) error {
	at := time.Now().UnixMilli()
	if err := s.store.HandleProcessEvents(ctx, agentID, ids, at); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for id, list := range s.open {
		if agentID != "" && id != agentID {
			continue
		}
		keep := list[:0]
		for _, e := range list {
			if e.HandledAt == 0 && (len(ids) == 0 || slices.Contains(ids, e.ID)) {
				e.HandledAt = at
			}
			if stillOpen(e) {
				keep = append(keep, e)
			}
		}
		s.open[id] = keep
	}
	return nil
}

// handleAllowedLocked handles suspicious events whose program is now
// whitelisted.
func (s *Service) handleAllowedLocked(ctx context.Context) error {
	at := time.Now().UnixMilli()
	var ids []int64
	for agentID, list := range s.open {
		keep := list[:0]
		for _, e := range list {
			g := &Group{Name: e.Name, Exe: e.Exe, User: e.User}
			if Suspicious(e.Kind) && e.HandledAt == 0 && allowed(s.rules, agentID, g) {
				e.HandledAt = at
				ids = append(ids, e.ID)
			}
			if stillOpen(e) {
				keep = append(keep, e)
			}
		}
		s.open[agentID] = keep
	}
	if len(ids) == 0 {
		return nil
	}
	return s.store.HandleProcessEvents(ctx, "", ids, at)
}

// Forget drops in-memory state of a deleted host.
func (s *Service) Forget(agentID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.latest, agentID)
	delete(s.open, agentID)
	delete(s.over, agentID)
	delete(s.baselines, agentID)
	s.rules = slices.DeleteFunc(s.rules, func(r *store.ProcessRule) bool { return r.AgentID == agentID })
}

// KindLabel names an event kind in notifications.
func KindLabel(kind string) string {
	switch kind {
	case KindNew:
		return "不在白名单"
	case KindTemp:
		return "从临时目录运行"
	case KindDeleted:
		return "可执行文件已删除"
	case KindCPU:
		return "CPU 占用过高"
	case KindMem:
		return "内存占用过高"
	}
	return kind
}

// Describe renders a short "name (path, user)" label for an event.
func Describe(e store.ProcessEvent) string {
	parts := []string{}
	if e.Exe != "" && e.Exe != e.Name {
		parts = append(parts, e.Exe)
	}
	if e.User != "" {
		parts = append(parts, "用户 "+e.User)
	}
	if len(parts) == 0 {
		return e.Name
	}
	return e.Name + "（" + strings.Join(parts, "，") + "）"
}
