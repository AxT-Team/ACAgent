package api

import (
	"net/http"
	"slices"
	"strconv"
	"time"

	"github.com/AxT-Team/ACAgent/internal/server/files"
	"github.com/AxT-Team/ACAgent/internal/server/monitor"
	"github.com/AxT-Team/ACAgent/internal/server/store"
)

type overview struct {
	AgentsTotal   int                 `json:"agents_total"`
	AgentsOnline  int                 `json:"agents_online"`
	MonitorsTotal int                 `json:"monitors_total"`
	MonitorsUp    int                 `json:"monitors_up"`
	MonitorsDown  int                 `json:"monitors_down"`
	AlertsFiring  int                 `json:"alerts_firing"`
	FilesTotal    int                 `json:"files_total"`
	FilesBreach   int                 `json:"files_breach"`
	ProcessAlerts int                 `json:"process_alerts"`
	NetIn         uint64              `json:"net_in"`
	NetOut        uint64              `json:"net_out"`
	ServerTime    int64               `json:"server_time"`
	RecentEvents  []*store.AlertEvent `json:"recent_events"`
}

func (s *Server) overview(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	agents, err := s.store.ListAgents(ctx)
	if err != nil {
		s.internalError(w, err)
		return
	}
	monitors, err := s.store.ListMonitors(ctx)
	if err != nil {
		s.internalError(w, err)
		return
	}
	firing, err := s.store.FiringEvents(ctx)
	if err != nil {
		s.internalError(w, err)
		return
	}
	// enough history for the separate host and service timelines
	recent, err := s.store.RecentEvents(ctx, 40)
	if err != nil {
		s.internalError(w, err)
		return
	}

	o := overview{
		AgentsTotal:   len(agents),
		MonitorsTotal: len(monitors),
		AlertsFiring:  len(firing),
		ServerTime:    time.Now().UnixMilli(),
		RecentEvents:  recent,
	}
	for _, a := range agents {
		st, _ := s.hub.State(a.ID)
		if !st.Online {
			continue
		}
		o.AgentsOnline++
		if st.Latest != nil {
			o.NetIn += st.Latest.NetIn
			o.NetOut += st.Latest.NetOut
		}
	}
	for _, st := range s.monitors.Statuses() {
		switch st.State {
		case monitor.StateUp:
			o.MonitorsUp++
		case monitor.StateDown:
			o.MonitorsDown++
		}
	}
	watches := s.files.Watches()
	o.FilesTotal = len(watches)
	for _, a := range agents {
		for _, fw := range watches {
			if fw.Enabled && files.Covers(fw, a.ID) && s.files.Status(fw.ID, a.ID).State == files.StateBreach {
				o.FilesBreach++
			}
		}
		o.ProcessAlerts += s.procs.Summary(a.ID).Suspicious
	}
	writeJSON(w, http.StatusOK, o)
}

type publicAgent struct {
	Name     string  `json:"name"`
	Group    string  `json:"group"`
	Online   bool    `json:"online"`
	CPU      float32 `json:"cpu"`
	MemPct   float64 `json:"mem_pct"`
	DiskPct  float64 `json:"disk_pct"`
	NetIn    uint64  `json:"net_in"`
	NetOut   uint64  `json:"net_out"`
	Uptime   uint64  `json:"uptime"`
	Platform string  `json:"platform"`
}

type publicMonitor struct {
	ID        int64             `json:"id,omitempty"` // console previews only
	Name      string            `json:"name"`
	Type      string            `json:"type"`
	State     string            `json:"state"`
	Uptime24h float64           `json:"uptime_24h"`
	Recent    []bool            `json:"recent"`
	Checks    []publicCheck     `json:"checks"`
	Days      []store.DayUptime `json:"days"`
}

type publicCheck struct {
	TS int64 `json:"ts"`
	OK bool  `json:"ok"`
}

const statusDays = 90

// zoneOffset is the visitor's UTC offset from ?tz= in minutes east of UTC,
// so daily uptime starts at the visitor's midnight; UTC when absent.
func zoneOffset(r *http.Request) time.Duration {
	m, err := strconv.Atoi(r.URL.Query().Get("tz"))
	if err != nil || m < -14*60 || m > 14*60 {
		return 0
	}
	return time.Duration(m) * time.Minute
}

// publicStatus exposes a redacted view of hosts and monitors flagged public:
// no IPs, endpoints or targets.
func (s *Server) publicStatus(w http.ResponseWriter, r *http.Request) {
	s.writePublicStatus(w, r, false)
}

// statusThemePreview is the default status page for the designer in the
// console: services in their usual order, with the ids the designer needs to
// apply the order being edited.
func (s *Server) statusThemePreview(w http.ResponseWriter, r *http.Request) {
	s.writePublicStatus(w, r, true)
}

func (s *Server) writePublicStatus(w http.ResponseWriter, r *http.Request, withIDs bool) {
	all, err := s.store.ListAgents(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	agents := []*store.Agent{}
	for _, a := range all {
		if a.Public {
			agents = append(agents, a)
		}
	}
	views, err := s.monitorViews(r, func(m *store.Monitor) bool { return m.Public })
	if err != nil {
		s.internalError(w, err)
		return
	}
	groups, err := s.store.ListGroups(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	theme := s.defaultTheme(r)
	order := theme.ServiceOrder
	if withIDs {
		order = nil
	}
	groups = slices.DeleteFunc(groups, func(g *store.StatusGroup) bool { return !g.Public })
	views, sections := layoutServices(views, groups, order)
	payload, err := s.statusPayload(r, agents, views, withIDs)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if !withIDs {
		for i := range sections {
			sections[i].ID = 0
		}
	}
	payload["theme"] = theme
	payload["service_groups"] = sections
	writeJSON(w, http.StatusOK, payload)
}

type serviceGroup struct {
	ID       int64  `json:"id,omitempty"` // console previews only
	Name     string `json:"name"`
	Monitors []int  `json:"monitors"` // positions in the payload's monitors
}

// serviceRank is where key sits in a status page's service order; services
// not in it come after, in their usual order.
func serviceRank(order []string, key string) int {
	if i := slices.Index(order, key); i >= 0 {
		return i
	}
	return len(order)
}

func monitorKey(id int64) string { return "m:" + strconv.FormatInt(id, 10) }

// layoutServices lays out a page: on the default page monitors that belong
// to a public group, on a group's page those of its included groups, are
// folded into it, the rest stand alone, and these blocks follow the
// page's service order. Each group's monitors are placed together, so the
// page shows a group where its first monitor is. Groups only reference
// monitors already on the page, so they reveal nothing beyond which public
// page lists them.
func layoutServices(views []monitorView, groups []*store.StatusGroup, order []string) ([]monitorView, []serviceGroup) {
	type block struct {
		key     string
		group   *store.StatusGroup
		members []monitorView
	}
	byID := make(map[int64]monitorView, len(views))
	for _, v := range views {
		byID[v.ID] = v
	}
	blocks := []block{}
	grouped := map[int64]bool{}
	for _, g := range groups {
		b := block{key: "g:" + strconv.FormatInt(g.ID, 10), group: g}
		for _, id := range g.Monitors {
			if v, ok := byID[id]; ok {
				b.members = append(b.members, v)
				grouped[id] = true
			}
		}
		if len(b.members) > 0 {
			blocks = append(blocks, b)
		}
	}
	for _, v := range views {
		if !grouped[v.ID] {
			blocks = append(blocks, block{key: monitorKey(v.ID), members: []monitorView{v}})
		}
	}
	slices.SortStableFunc(blocks, func(a, b block) int {
		return serviceRank(order, a.key) - serviceRank(order, b.key)
	})

	out := make([]monitorView, 0, len(views))
	pos := make(map[int64]int, len(views))
	for _, b := range blocks {
		for _, v := range b.members {
			if _, ok := pos[v.ID]; !ok {
				pos[v.ID] = len(out)
				out = append(out, v)
			}
		}
	}
	sections := []serviceGroup{}
	for _, b := range blocks {
		if b.group == nil {
			continue
		}
		sg := serviceGroup{ID: b.group.ID, Name: b.group.Name, Monitors: []int{}}
		for _, v := range b.members {
			sg.Monitors = append(sg.Monitors, pos[v.ID])
		}
		sections = append(sections, sg)
	}
	return out, sections
}

// statusPayload renders the redacted status document for the given hosts
// and monitors, in the order given.
func (s *Server) statusPayload(r *http.Request, agents []*store.Agent, views []monitorView, withIDs bool) (map[string]any, error) {
	outAgents := []publicAgent{}
	for _, a := range agents {
		st, _ := s.hub.State(a.ID)
		p := publicAgent{Name: a.Name, Group: a.Group, Online: st.Online, Platform: a.HostInfo.Platform}
		if st.Latest != nil {
			p.CPU = st.Latest.CPU
			p.MemPct = pct(st.Latest.MemUsed, a.HostInfo.MemTotal)
			p.DiskPct = pct(st.Latest.DiskUsed, a.HostInfo.DiskTotal)
			p.NetIn, p.NetOut, p.Uptime = st.Latest.NetIn, st.Latest.NetOut, st.Latest.Uptime
		}
		outAgents = append(outAgents, p)
	}

	outMonitors := []publicMonitor{}
	overall := make([]store.DayUptime, statusDays)
	offset := zoneOffset(r)
	for _, v := range views {
		p := publicMonitor{Name: v.Name, Type: v.Type, State: v.Status.State, Uptime24h: v.Uptime24h, Recent: []bool{}, Checks: []publicCheck{}}
		if withIDs {
			p.ID = v.ID
		}
		for _, res := range v.Recent {
			p.Recent = append(p.Recent, res.OK)
			p.Checks = append(p.Checks, publicCheck{TS: res.TS, OK: res.OK})
		}
		days, err := s.store.DailyUptime(r.Context(), v.ID, statusDays, offset)
		if err != nil {
			return nil, err
		}
		p.Days = days
		for i, d := range days {
			overall[i].Day = d.Day
			overall[i].Total += d.Total
			overall[i].OK += d.OK
		}
		outMonitors = append(outMonitors, p)
	}
	return map[string]any{
		"agents":      outAgents,
		"monitors":    outMonitors,
		"days":        overall,
		"server_time": time.Now().UnixMilli(),
	}, nil
}
func pct(used, total uint64) float64 {
	if total == 0 {
		return 0
	}
	return float64(used) / float64(total) * 100
}
