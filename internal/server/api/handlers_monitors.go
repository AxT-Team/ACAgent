package api

import (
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

func (s *Server) monitorViews(r *http.Request, onlyPublic bool) ([]monitorView, error) {
	list, err := s.store.ListMonitors(r.Context())
	if err != nil {
		return nil, err
	}
	statuses := s.monitors.Statuses()
	out := make([]monitorView, 0, len(list))
	for _, m := range list {
		if onlyPublic && !m.Public {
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
	views, err := s.monitorViews(r, false)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, views)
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
	if !readJSON(w, r, m) {
		return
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
