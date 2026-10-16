package api

import (
	"net/http"
	"time"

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
	recent, err := s.store.RecentEvents(ctx, 8)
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

// publicStatus exposes a redacted view: no IPs, endpoints or targets.
func (s *Server) publicStatus(w http.ResponseWriter, r *http.Request) {
	agents, err := s.store.ListAgents(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	outAgents := []publicAgent{}
	for _, a := range agents {
		if !a.Public {
			continue
		}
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

	views, err := s.monitorViews(r, true)
	if err != nil {
		s.internalError(w, err)
		return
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
			s.internalError(w, err)
			return
		}
		p.Days = days
		for i, d := range days {
			overall[i].Day = d.Day
			overall[i].Total += d.Total
			overall[i].OK += d.OK
		}
		outMonitors = append(outMonitors, p)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"agents":      outAgents,
		"monitors":    outMonitors,
		"days":        overall,
		"server_time": time.Now().UnixMilli(),
	})
}

func pct(used, total uint64) float64 {
	if total == 0 {
		return 0
	}
	return float64(used) / float64(total) * 100
}
