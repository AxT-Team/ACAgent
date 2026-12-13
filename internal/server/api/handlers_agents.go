package api

import (
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/AxT-Team/ACAgent/internal/server/auth"
	"github.com/AxT-Team/ACAgent/internal/server/gateway"
	"github.com/AxT-Team/ACAgent/internal/server/geoip"
	"github.com/AxT-Team/ACAgent/internal/server/hub"
	"github.com/AxT-Team/ACAgent/internal/server/store"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

type agentView struct {
	*store.Agent
	// Country is detected from RemoteIP; Region overrides it when set.
	Country string         `json:"country"`
	State   hub.AgentState `json:"state"`
}

var regionRE = regexp.MustCompile(`^([A-Z]{2})?$`)

type agentCredentials struct {
	Agent   agentView `json:"agent"`
	Token   string    `json:"token"`
	Config  string    `json:"config"`
	Install string    `json:"install"`
	// InstallWindows is run in an elevated PowerShell.
	InstallWindows string `json:"install_windows"`
	// Base is the panel URL that serves the installers and Endpoint the
	// agent WebSocket URL; the UI builds commands with extra options from them.
	Base     string `json:"base"`
	Endpoint string `json:"endpoint"`
}

var metricRanges = map[string]struct {
	since  time.Duration
	bucket time.Duration
}{
	"15m": {15 * time.Minute, 5 * time.Second},
	"1h":  {time.Hour, 15 * time.Second},
	"6h":  {6 * time.Hour, time.Minute},
	"24h": {24 * time.Hour, 5 * time.Minute},
	"7d":  {7 * 24 * time.Hour, 30 * time.Minute},
	"14d": {14 * 24 * time.Hour, time.Hour},
}

func (s *Server) view(a *store.Agent) agentView {
	st, _ := s.hub.State(a.ID)
	return agentView{Agent: a, Country: geoip.Country(a.RemoteIP), State: st}
}

func (s *Server) listAgents(w http.ResponseWriter, r *http.Request) {
	agents, err := s.store.ListAgents(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	out := make([]agentView, 0, len(agents))
	for _, a := range agents {
		out = append(out, s.view(a))
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) getAgent(w http.ResponseWriter, r *http.Request) {
	a, err := s.store.GetAgent(r.Context(), r.PathValue("id"))
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, s.view(a))
}

func (s *Server) createAgent(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name  string `json:"name"`
		Group string `json:"group"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		writeError(w, http.StatusBadRequest, "name is required")
		return
	}
	id := strings.ToLower(auth.RandomToken(6))
	token := auth.RandomToken(32)
	if err := s.store.CreateAgent(r.Context(), id, req.Name, req.Group, gateway.HashToken(token)); err != nil {
		s.internalError(w, err)
		return
	}
	a, err := s.store.GetAgent(r.Context(), id)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, s.credentials(r, a, token))
}

func (s *Server) rotateAgentToken(w http.ResponseWriter, r *http.Request) {
	a, err := s.store.GetAgent(r.Context(), r.PathValue("id"))
	if err != nil {
		s.internalError(w, err)
		return
	}
	token := auth.RandomToken(32)
	if err := s.store.SetAgentToken(r.Context(), a.ID, gateway.HashToken(token)); err != nil {
		s.internalError(w, err)
		return
	}
	s.hub.Kick(a.ID)
	writeJSON(w, http.StatusOK, s.credentials(r, a, token))
}

func (s *Server) credentials(r *http.Request, a *store.Agent, token string) agentCredentials {
	base := strings.TrimRight(s.cfg.PublicURL, "/")
	if base == "" {
		scheme := "http"
		if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
			scheme = "https"
		}
		base = scheme + "://" + r.Host
	}
	wsURL := strings.Replace(strings.Replace(base, "https://", "wss://", 1), "http://", "ws://", 1) + "/agent/ws"
	cfg := fmt.Sprintf("server:\n  endpoints:\n    - %s\n  selection: auto\n  token: %s\n", wsURL, token)
	install := fmt.Sprintf("curl -fsSL %s/install.sh | sudo bash -s -- --endpoint %s --token %s", base, wsURL, token)
	installWindows := fmt.Sprintf("[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072; "+
		"& ([scriptblock]::Create((irm %s/install.ps1))) -Endpoint '%s' -Token '%s'", base, wsURL, token)
	return agentCredentials{Agent: s.view(a), Token: token, Config: cfg, Install: install, InstallWindows: installWindows, Base: base, Endpoint: wsURL}
}

func (s *Server) patchAgent(w http.ResponseWriter, r *http.Request) {
	var p store.AgentPatch
	if !readJSON(w, r, &p) {
		return
	}
	if p.Region != nil && !regionRE.MatchString(*p.Region) {
		writeError(w, http.StatusBadRequest, "region must be an ISO 3166-1 alpha-2 country code such as \"JP\", or empty")
		return
	}
	id := r.PathValue("id")
	if err := s.store.PatchAgent(r.Context(), id, p); err != nil {
		s.internalError(w, err)
		return
	}
	a, err := s.store.GetAgent(r.Context(), id)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, s.view(a))
}

func (s *Server) deleteAgent(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if err := s.store.DeleteAgent(r.Context(), id); err != nil {
		s.internalError(w, err)
		return
	}
	s.hub.Kick(id)
	s.files.Forget(id)
	s.procs.Forget(id)
	_ = s.monitors.Reload(r.Context())
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) agentMetrics(w http.ResponseWriter, r *http.Request) {
	rng, ok := metricRanges[r.URL.Query().Get("range")]
	if !ok {
		rng = metricRanges["1h"]
	}
	points, err := s.store.QueryMetrics(r.Context(), r.PathValue("id"), rng.since, rng.bucket)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, points)
}

// boostAgent asks the agent to report every second for a minute while the
// detail page is open.
func (s *Server) boostAgent(w http.ResponseWriter, r *http.Request) {
	ok := s.hub.Send(r.PathValue("id"), &pb.Envelope{Body: &pb.Envelope_SetReportInterval{
		SetReportInterval: &pb.SetReportInterval{IntervalS: 1, DurationS: 60},
	}})
	writeJSON(w, http.StatusOK, map[string]bool{"sent": ok})
}
