package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"

	"github.com/AxT-Team/ACAgent/internal/plugin"
	"github.com/AxT-Team/ACAgent/internal/server/plugins"
	"github.com/AxT-Team/ACAgent/internal/server/store"
)

// riskNotAccepted is returned when a request that installs a plugin or
// sends one to hosts does not carry the explicit acknowledgement the panel
// collects. It keeps scripts and API keys from doing either by accident.
const riskNotAccepted = "插件是第三方程序：带命令的插件会在主机上以 Agent 的权限运行，带页面的插件可以读取被允许的面板数据。请求必须带 accept_risk 才能安装、下发插件或允许它读取面板数据"

type pluginTarget struct {
	AgentID        string              `json:"agent_id"`
	AgentName      string              `json:"agent_name"`
	Online         bool                `json:"online"`
	PluginsEnabled bool                `json:"plugins_enabled"`
	State          string              `json:"state"` // pending until the host reports
	Error          string              `json:"error"`
	UpdatedAt      int64               `json:"updated_at"`
	Report         *store.PluginReport `json:"report"`
}

type pluginView struct {
	*store.Plugin
	Targets []pluginTarget `json:"targets"`
}

func (s *Server) listPlugins(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	list, err := s.store.ListPlugins(ctx)
	if err != nil {
		s.internalError(w, err)
		return
	}
	agents, err := s.store.ListAgents(ctx)
	if err != nil {
		s.internalError(w, err)
		return
	}
	states, err := s.store.ListPluginStates(ctx)
	if err != nil {
		s.internalError(w, err)
		return
	}
	type key struct{ plugin, agent string }
	stateOf := map[key]store.PluginState{}
	for _, st := range states {
		stateOf[key{st.PluginID, st.AgentID}] = st
	}
	out := []pluginView{}
	for _, p := range list {
		v := pluginView{Plugin: p, Targets: []pluginTarget{}}
		latest, err := s.store.LatestPluginReports(ctx, p.ID)
		if err != nil {
			s.internalError(w, err)
			return
		}
		reports := map[string]*store.PluginReport{}
		for i := range latest {
			reports[latest[i].AgentID] = &latest[i]
		}
		for _, a := range agents {
			if !plugins.Covers(p, a.ID) {
				continue
			}
			hs, _ := s.hub.State(a.ID)
			t := pluginTarget{
				AgentID: a.ID, AgentName: a.Name, Online: hs.Online, PluginsEnabled: a.HostInfo.Features.Plugins,
				State: "pending", Report: reports[a.ID],
			}
			if st, ok := stateOf[key{p.ID, a.ID}]; ok {
				t.State, t.Error, t.UpdatedAt = st.State, st.Error, st.UpdatedAt
			}
			v.Targets = append(v.Targets, t)
		}
		out = append(out, v)
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) pluginStore(w http.ResponseWriter, r *http.Request) {
	out := struct {
		IndexURL string               `json:"index_url"`
		Plugins  []plugins.IndexEntry `json:"plugins"`
		Error    string               `json:"error"`
	}{IndexURL: s.plugins.IndexURL(r.Context()), Plugins: []plugins.IndexEntry{}}
	entries, err := s.plugins.Index(r.Context())
	if err != nil {
		out.Error = err.Error()
	} else {
		out.Plugins = entries
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) setPluginStore(w http.ResponseWriter, r *http.Request) {
	var req struct {
		IndexURL string `json:"index_url"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if err := s.plugins.SetIndexURL(r.Context(), req.IndexURL); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) installPlugin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		SHA256     string `json:"sha256"`
		AcceptRisk bool   `json:"accept_risk"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !req.AcceptRisk {
		writeError(w, http.StatusBadRequest, riskNotAccepted)
		return
	}
	if !plugin.ValidID(req.SHA256) {
		writeError(w, http.StatusBadRequest, "invalid sha256")
		return
	}
	p, err := s.plugins.InstallFromIndex(r.Context(), req.SHA256)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, p)
}

// uploadPlugin installs a package sent as the raw request body.
func (s *Server) uploadPlugin(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("accept_risk") != "1" {
		writeError(w, http.StatusBadRequest, riskNotAccepted)
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, plugin.MaxPackageSize))
	if err != nil {
		writeError(w, http.StatusRequestEntityTooLarge, "插件包不能超过 64 MB")
		return
	}
	p, err := s.plugins.Install(r.Context(), data, plugins.SourceUpload)
	if err != nil {
		writeError(w, http.StatusBadRequest, "不是有效的插件包："+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (s *Server) updatePlugin(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, err := s.store.GetPlugin(ctx, r.PathValue("id"))
	if err != nil {
		s.internalError(w, err)
		return
	}
	before := *p
	var req struct {
		Enabled   *bool            `json:"enabled"`
		AllAgents *bool            `json:"all_agents"`
		Agents    *[]string        `json:"agents"`
		Config    *json.RawMessage `json:"config"`
		// Granted lets the plugin page read the panel data named by the
		// plugin's permissions.
		Granted    *bool `json:"granted"`
		AcceptRisk bool  `json:"accept_risk"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Enabled != nil {
		p.Enabled = *req.Enabled
	}
	if req.AllAgents != nil {
		p.AllAgents = *req.AllAgents
	}
	if req.Agents != nil {
		p.Agents = *req.Agents
		for _, id := range p.Agents {
			if _, err := s.store.GetAgent(ctx, id); err != nil {
				writeError(w, http.StatusBadRequest, "host not found: "+id)
				return
			}
		}
	}
	if req.Config != nil {
		raw := *req.Config
		var obj map[string]any
		if len(raw) > plugin.MaxConfigSize || json.Unmarshal(raw, &obj) != nil {
			writeError(w, http.StatusBadRequest, "插件配置必须是 JSON 对象，且不超过 16 KB")
			return
		}
		p.Config = string(raw)
	}
	if req.Granted != nil {
		p.Granted = *req.Granted && len(p.Permissions) > 0
	}
	if p.PanelOnly {
		p.Enabled, p.AllAgents, p.Agents = false, false, []string{}
	}
	// sending to more hosts than before, or letting the page read panel
	// data, needs the acknowledgement
	if (widens(&before, p) || (p.Granted && !before.Granted)) && !req.AcceptRisk {
		writeError(w, http.StatusBadRequest, riskNotAccepted)
		return
	}
	if err := s.store.UpdatePluginTargets(ctx, p); err != nil {
		s.internalError(w, err)
		return
	}
	agents, err := s.store.ListAgents(ctx)
	if err != nil {
		s.internalError(w, err)
		return
	}
	for _, a := range agents {
		if plugins.Covers(&before, a.ID) && !plugins.Covers(p, a.ID) {
			_ = s.store.DeletePluginState(ctx, p.ID, a.ID)
		}
	}
	if err := s.plugins.Reload(ctx); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

// widens reports whether after sends the plugin to a host before did not.
func widens(before, after *store.Plugin) bool {
	if !after.Enabled {
		return false
	}
	if !before.Enabled {
		return after.AllAgents || len(after.Agents) > 0
	}
	if after.AllAgents {
		return !before.AllAgents
	}
	for _, id := range after.Agents {
		if !plugins.Covers(before, id) {
			return true
		}
	}
	return false
}

func (s *Server) deletePlugin(w http.ResponseWriter, r *http.Request) {
	if err := s.plugins.Delete(r.Context(), r.PathValue("id")); err != nil {
		s.internalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) pluginReports(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > store.PluginReportsKept {
		limit = 100
	}
	list, err := s.store.PluginReports(r.Context(), r.PathValue("id"), r.URL.Query().Get("agent_id"), limit)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

// pluginPage serves the HTML page a plugin ships. It is third-party code,
// so the CSP sandbox gives it an opaque origin (no cookies, no API access)
// and forbids every network request: the page only gets the data the
// console posts to it and cannot send that data anywhere.
func (s *Server) pluginPage(w http.ResponseWriter, r *http.Request) {
	page, err := s.plugins.Page(r.PathValue("id"))
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			http.NotFound(w, r)
			return
		}
		s.internalError(w, err)
		return
	}
	h := w.Header()
	h.Set("Content-Security-Policy", "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; frame-ancestors 'self'")
	h.Set("X-Frame-Options", "SAMEORIGIN")
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	_, _ = w.Write(page)
}
