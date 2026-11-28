package api

import (
	"net/http"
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
	Name      string            `json:"name"`
	Type      string            `json:"type"`
	State     string            `json:"state"`
	Uptime24h float64           `json:"uptime_24h"`
	Recent    []bool            `json:"recent"`
	Days      []store.DayUptime `json:"days"`
}

const statusDays = 90

// publicStatus exposes a redacted view of hosts and monitors flagged public:
// no IPs, endpoints or targets.
func (s *Server) publicStatus(w http.ResponseWriter, r *http.Request) {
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
	payload, err := s.statusPayload(r, agents, views)
	if err != nil {
		s.internalError(w, err)
		return
	}
	payload["theme"] = s.defaultTheme(r)
	sections, err := s.publicSections(r, views)
	if err != nil {
		s.internalError(w, err)
		return
	}
	payload["service_groups"] = sections
	writeJSON(w, http.StatusOK, payload)
}

type serviceGroup struct {
	Name     string `json:"name"`
	Monitors []int  `json:"monitors"` // positions in the payload's monitors
}

// publicSections folds the default page's monitors into the public groups
// they belong to. It only references monitors already on the page, so it
// reveals nothing beyond which public page lists them.
func (s *Server) publicSections(r *http.Request, views []monitorView) ([]serviceGroup, error) {
	groups, err := s.store.ListGroups(r.Context())
	if err != nil {
		return nil, err
	}
	pos := make(map[int64]int, len(views))
	for i, v := range views {
		pos[v.ID] = i
	}
	out := []serviceGroup{}
	for _, g := range groups {
		if !g.Public {
			continue
		}
		sg := serviceGroup{Name: g.Name, Monitors: []int{}}
		for _, id := range g.Monitors {
			if i, ok := pos[id]; ok {
				sg.Monitors = append(sg.Monitors, i)
			}
		}
		if len(sg.Monitors) > 0 {
			out = append(out, sg)
		}
	}
	return out, nil
}

// statusPayload renders the redacted status document for the given hosts
// and monitors, in the order given.
func (s *Server) statusPayload(r *http.Request, agents []*store.Agent, views []monitorView) (map[string]any, error) {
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
	for _, v := range views {
		p := publicMonitor{Name: v.Name, Type: v.Type, State: v.Status.State, Uptime24h: v.Uptime24h, Recent: []bool{}}
		for _, res := range v.Recent {
			p.Recent = append(p.Recent, res.OK)
		}
		days, err := s.store.DailyUptime(r.Context(), v.ID, statusDays)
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
