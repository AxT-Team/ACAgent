package api

import (
	"errors"
	"math"
	"net/http"
	"slices"
	"time"

	"github.com/AxT-Team/ACAgent/internal/server/auth"
	"github.com/AxT-Team/ACAgent/internal/server/monitor"
	"github.com/AxT-Team/ACAgent/internal/server/store"
)

const recentResults = 40

type monitorView struct {
	*store.Monitor
	Status    monitor.Status        `json:"status"`
	Uptime24h float64               `json:"uptime_24h"`
	Uptime7d  float64               `json:"uptime_7d"`
	Recent    []store.MonitorResult `json:"recent"`
}

// monitorViews lists monitors with their live status and uptime; keep, when
// set, selects which monitors to include.
func (s *Server) monitorViews(r *http.Request, keep func(*store.Monitor) bool) ([]monitorView, error) {
	list, err := s.store.ListMonitors(r.Context())
	if err != nil {
		return nil, err
	}
	statuses := s.monitors.Statuses()
	out := make([]monitorView, 0, len(list))
	for _, m := range list {
		if keep != nil && !keep(m) {
			continue
		}
		v := monitorView{Monitor: m, Status: statuses[m.ID]}
		v.Uptime24h, _ = s.store.Uptime(r.Context(), m.ID, 24*time.Hour)
		v.Uptime7d, _ = s.store.Uptime(r.Context(), m.ID, 7*24*time.Hour)
		v.Recent, _ = s.store.MonitorResults(r.Context(), m.ID, 24*time.Hour, recentResults)
		slices.Reverse(v.Recent)
		out = append(out, v)
	}
	return out, nil
}

func (s *Server) listMonitors(w http.ResponseWriter, r *http.Request) {
	views, err := s.monitorViews(r, nil)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if !isAdmin(r) {
		for i := range views {
			views[i].Monitor = redactMonitor(views[i].Monitor)
		}
	}
	writeJSON(w, http.StatusOK, views)
}

// redactMonitor hides what a read-only account must not see: the push
// token (anyone holding it can report heartbeats) and request headers and
// bodies, which often carry credentials.
func redactMonitor(m *store.Monitor) *store.Monitor {
	out := *m
	out.PushToken = ""
	out.Spec.Body = ""
	if len(m.Spec.Headers) > 0 {
		out.Spec.Headers = map[string]string{}
		for k := range m.Spec.Headers {
			out.Spec.Headers[k] = secretMask
		}
	}
	return &out
}

func (s *Server) saveMonitor(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	m := &store.Monitor{Enabled: true, Retries: 1}
	if id != 0 {
		existing, err := s.store.GetMonitor(r.Context(), id)
		if err != nil {
			s.internalError(w, err)
			return
		}
		m = existing
	}
	pushToken := m.PushToken
	// headers are replaced, not merged; a masked value keeps the stored one
	prevHeaders := m.Spec.Headers
	m.Spec.Headers = nil
	if !readJSON(w, r, m) {
		return
	}
	for k, v := range m.Spec.Headers {
		if v == secretMask {
			if old, ok := prevHeaders[k]; ok {
				m.Spec.Headers[k] = old
			} else {
				delete(m.Spec.Headers, k)
			}
		}
	}
	m.ID = id
	m.PushToken = pushToken
	if !slices.Contains(monitor.Types, m.Type) {
		writeError(w, http.StatusBadRequest, "unsupported monitor type")
		return
	}
	if err := monitor.Validate(m); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if m.Executor != "server" {
		if _, err := s.store.GetAgent(r.Context(), m.Executor); err != nil {
			writeError(w, http.StatusBadRequest, "executor agent not found")
			return
		}
	}
	if m.Type == "push" && m.PushToken == "" {
		m.PushToken = auth.RandomToken(18)
	}
	if err := s.store.SaveMonitor(r.Context(), m); err != nil {
		s.internalError(w, err)
		return
	}
	if err := s.monitors.Reload(r.Context()); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, m)
}

func (s *Server) deleteMonitor(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	if err := s.store.DeleteMonitor(r.Context(), id); err != nil {
		s.internalError(w, err)
		return
	}
	_ = s.monitors.Reload(r.Context())
	w.WriteHeader(http.StatusNoContent)
}

// clearMonitorResults deletes a monitor's check history but keeps the
// monitor and its settings.
func (s *Server) clearMonitorResults(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	if _, err := s.store.GetMonitor(r.Context(), id); errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "monitor not found")
		return
	} else if err != nil {
		s.internalError(w, err)
		return
	}
	n, err := s.store.ClearMonitorResults(r.Context(), id)
	if err != nil {
		s.internalError(w, err)
		return
	}
	s.monitors.ResetStatus(id)
	writeJSON(w, http.StatusOK, map[string]int64{"deleted": n})
}

func (s *Server) monitorResults(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	since := 24 * time.Hour
	if r.URL.Query().Get("range") == "7d" {
		since = 7 * 24 * time.Hour
	}
	results, err := s.store.MonitorResults(r.Context(), id, since, 5000)
	if err != nil {
		s.internalError(w, err)
		return
	}
	slices.Reverse(results)
	writeJSON(w, http.StatusOK, results)
}

// latencyRanges are the chart ranges and their default bucket widths, chosen
// for roughly 60-180 points per series.
var latencyRanges = map[string]struct{ span, step time.Duration }{
	"1h":  {time.Hour, time.Minute},
	"6h":  {6 * time.Hour, 3 * time.Minute},
	"24h": {24 * time.Hour, 10 * time.Minute},
	"7d":  {7 * 24 * time.Hour, time.Hour},
	"30d": {30 * 24 * time.Hour, 4 * time.Hour},
}

type latencySeries struct {
	ID     int64      `json:"id"`
	Name   string     `json:"name"`
	Type   string     `json:"type"`
	Avg    []*float64 `json:"avg"`
	Min    []*int64   `json:"min"`
	Max    []*int64   `json:"max"`
	Checks []int64    `json:"checks"`
	Failed []int64    `json:"failed"`
}

// latencyPayload buckets the latency of the given monitors over the range
// named by ?range= (24h by default). Buckets are never narrower than the
// longest check interval, so a slow monitor does not draw a broken line.
func (s *Server) latencyPayload(r *http.Request, monitors []*store.Monitor) (map[string]any, error) {
	rng, ok := latencyRanges[r.URL.Query().Get("range")]
	if !ok {
		rng = latencyRanges["24h"]
	}
	step := rng.step
	ids := make([]int64, 0, len(monitors))
	for _, m := range monitors {
		ids = append(ids, m.ID)
		if iv := time.Duration(m.IntervalS) * time.Second; iv > step {
			step = iv.Round(time.Minute)
		}
	}
	stepMs := step.Milliseconds()
	last := time.Now().UnixMilli() / stepMs
	first := last - int64(rng.span/step) + 1
	times := make([]int64, 0, last-first+1)
	for b := first; b <= last; b++ {
		times = append(times, b*stepMs)
	}

	buckets, err := s.store.MonitorLatency(r.Context(), ids, first*stepMs, step)
	if err != nil {
		return nil, err
	}
	series := make([]latencySeries, 0, len(monitors))
	for _, m := range monitors {
		ls := latencySeries{
			ID: m.ID, Name: m.Name, Type: m.Type,
			Avg: make([]*float64, len(times)), Min: make([]*int64, len(times)), Max: make([]*int64, len(times)),
			Checks: make([]int64, len(times)), Failed: make([]int64, len(times)),
		}
		for i, ts := range times {
			b, ok := buckets[m.ID][ts]
			if !ok {
				continue
			}
			ls.Checks[i], ls.Failed[i] = b.Checks, b.Failed
			if b.Avg >= 0 {
				avg := math.Round(b.Avg*10) / 10
				lo, hi := b.Min, b.Max
				ls.Avg[i], ls.Min[i], ls.Max[i] = &avg, &lo, &hi
			}
		}
		series = append(series, ls)
	}
	return map[string]any{"step": stepMs, "times": times, "series": series}, nil
}

func (s *Server) monitorLatency(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	m, err := s.store.GetMonitor(r.Context(), id)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "monitor not found")
		return
	} else if err != nil {
		s.internalError(w, err)
		return
	}
	payload, err := s.latencyPayload(r, []*store.Monitor{m})
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, payload)
}

// groupLatency charts the monitors of one group, in the group's order.
func (s *Server) groupLatency(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	g, err := s.store.GetGroup(r.Context(), id)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "group not found")
		return
	} else if err != nil {
		s.internalError(w, err)
		return
	}
	list, err := s.store.ListMonitors(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	members := make([]*store.Monitor, 0, len(g.Monitors))
	for _, mid := range g.Monitors {
		if i := slices.IndexFunc(list, func(m *store.Monitor) bool { return m.ID == mid }); i >= 0 {
			members = append(members, list[i])
		}
	}
	payload, err := s.latencyPayload(r, members)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, payload)
}

// push records a heartbeat for push monitors: /api/push/{token}?status=down&msg=...
func (s *Server) push(w http.ResponseWriter, r *http.Request) {
	m, err := s.store.MonitorByPushToken(r.Context(), r.PathValue("token"))
	if err != nil || !m.Enabled {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	q := r.URL.Query()
	ok := q.Get("status") != "down"
	msg := q.Get("msg")
	if len(msg) > 200 {
		msg = msg[:200]
	}
	s.monitors.RecordPush(r.Context(), m, ok, msg)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
