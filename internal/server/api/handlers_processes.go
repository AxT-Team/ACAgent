package api

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/AxT-Team/ACAgent/internal/server/procmon"
	"github.com/AxT-Team/ACAgent/internal/server/store"
)

type processHostView struct {
	procmon.HostSummary
	AgentName string              `json:"agent_name"`
	Online    bool                `json:"online"`
	Features  store.AgentFeatures `json:"features"`
}

func (s *Server) processConfig(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.procs.Config())
}

func (s *Server) saveProcessConfig(w http.ResponseWriter, r *http.Request) {
	cfg := s.procs.Config()
	if !readJSON(w, r, &cfg) {
		return
	}
	if err := cfg.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.procs.SetConfig(r.Context(), cfg); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, s.procs.Config())
}

func (s *Server) processHosts(w http.ResponseWriter, r *http.Request) {
	agents, err := s.store.ListAgents(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	out := make([]processHostView, 0, len(agents))
	for _, a := range agents {
		st, _ := s.hub.State(a.ID)
		out = append(out, processHostView{
			HostSummary: s.procs.Summary(a.ID), AgentName: a.Name, Online: st.Online, Features: a.HostInfo.Features,
		})
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) processSnapshot(w http.ResponseWriter, r *http.Request) {
	snap, ok := s.procs.Snapshot(r.PathValue("id"))
	if !ok {
		writeError(w, http.StatusNotFound, "该主机还没有上报进程列表")
		return
	}
	writeJSON(w, http.StatusOK, snap)
}

func (s *Server) processBaseline(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Replace bool `json:"replace"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	n, err := s.procs.SaveBaseline(r.Context(), r.PathValue("id"), req.Replace)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "该主机还没有上报进程列表")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int{"rules": n})
}

func (s *Server) listProcessRules(w http.ResponseWriter, r *http.Request) {
	agent := r.URL.Query().Get("agent")
	out := []*store.ProcessRule{}
	for _, rule := range s.procs.Rules() {
		if agent == "" || rule.AgentID == agent || rule.AgentID == "" {
			out = append(out, rule)
		}
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) addProcessRule(w http.ResponseWriter, r *http.Request) {
	var rule store.ProcessRule
	if !readJSON(w, r, &rule) {
		return
	}
	rule.ID = 0
	rule.Source = "manual"
	if err := procmon.ValidateRule(&rule); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if rule.AgentID != "" {
		if _, err := s.store.GetAgent(r.Context(), rule.AgentID); err != nil {
			writeError(w, http.StatusBadRequest, "host not found")
			return
		}
	}
	if err := s.procs.AddRule(r.Context(), &rule); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rule)
}

func (s *Server) deleteProcessRule(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	if err := s.procs.DeleteRule(r.Context(), id); err != nil {
		s.internalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) listProcessEvents(w http.ResponseWriter, r *http.Request) {
	limit, err := strconv.Atoi(r.URL.Query().Get("limit"))
	if err != nil || limit <= 0 || limit > 1000 {
		limit = 300
	}
	events, err := s.store.RecentProcessEvents(r.Context(), r.URL.Query().Get("agent"), limit)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, events)
}

func (s *Server) handleProcessEvents(w http.ResponseWriter, r *http.Request) {
	var req struct {
		AgentID string  `json:"agent_id"`
		IDs     []int64 `json:"ids"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if len(req.IDs) > 1000 {
		writeError(w, http.StatusBadRequest, "too many ids")
		return
	}
	if err := s.procs.Handle(r.Context(), req.AgentID, req.IDs); err != nil {
		s.internalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) allowProcessEvent(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	var req struct {
		AllHosts bool `json:"all_hosts"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if err := s.procs.AllowEvent(r.Context(), id, req.AllHosts); err != nil {
		if errors.Is(err, procmon.ErrUnidentified) {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		s.internalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
