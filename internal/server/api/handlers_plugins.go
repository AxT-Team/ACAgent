package api

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"path"
	"strconv"

	"github.com/AxT-Team/ACAgent/internal/plugin"
	"github.com/AxT-Team/ACAgent/internal/server/plugins"
	"github.com/AxT-Team/ACAgent/internal/server/store"
)

// riskNotAccepted is returned when a request that installs a plugin or
// sends one to hosts does not carry the explicit acknowledgement the panel
// collects. It keeps scripts and API keys from doing either by accident.
const riskNotAccepted = "插件是第三方程序：带命令的插件会在主机上以 Agent 的权限运行，带页面的插件可以读取面板数据并联网。请求必须带 accept_risk 才能安装或下发插件"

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
	// PageURL is where the plugin's page is served for the console to frame.
	PageURL      string               `json:"page_url"`
	ConfigSchema *plugin.ConfigSchema `json:"config_schema"`
	Targets      []pluginTarget       `json:"targets"`
}

// masked returns p with its secrets masked, the only form the panel gets.
func (s *Server) masked(p *store.Plugin) *store.Plugin {
	c := *p
	c.Config = s.plugins.MaskedConfig(p)
	c.Icon = s.plugins.Icon(p.ID)
	return &c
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
		v := pluginView{Plugin: s.masked(p), PageURL: s.plugins.PageURL(p.ID), ConfigSchema: s.plugins.Schema(p.ID), Targets: []pluginTarget{}}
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
	writeJSON(w, http.StatusOK, s.masked(p))
}

// uploadPlugin installs a package sent as the raw request body. The
// signature query parameter may carry its official signature.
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
	p, err := s.plugins.Install(r.Context(), data, plugins.SourceUpload, r.URL.Query().Get("signature"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "不是有效的插件包："+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, s.masked(p))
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
		Enabled    *bool            `json:"enabled"`
		AllAgents  *bool            `json:"all_agents"`
		Agents     *[]string        `json:"agents"`
		Config     *json.RawMessage `json:"config"`
		AcceptRisk bool             `json:"accept_risk"`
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
		if schema := s.plugins.Schema(p.ID); schema != nil {
			var old map[string]any
			_ = json.Unmarshal([]byte(before.Config), &old)
			schema.RestoreSecrets(obj, old)
			if err := schema.Check(obj); err != nil {
				var ce *plugin.ConfigError
				if errors.As(err, &ce) {
					writeError(w, http.StatusBadRequest, fmt.Sprintf("插件配置项 %s 不正确：%s", ce.Path, ce.Err))
				} else {
					writeError(w, http.StatusBadRequest, err.Error())
				}
				return
			}
			if raw, err = json.Marshal(obj); err != nil || len(raw) > plugin.MaxConfigSize {
				writeError(w, http.StatusBadRequest, "插件配置必须是 JSON 对象，且不超过 16 KB")
				return
			}
		}
		p.Config = string(raw)
	}
	if p.PanelOnly {
		p.Enabled, p.AllAgents, p.Agents = false, false, []string{}
	}
	// sending to more hosts than before needs the acknowledgement
	if widens(&before, p) && !req.AcceptRisk {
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
	writeJSON(w, http.StatusOK, s.masked(p))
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

// pluginSandbox is sent with every file of a plugin page. The page is
// third-party code that lays itself out and uses the network as it likes,
// but the sandbox gives it an opaque origin: it has no session, so it
// cannot call the API. It reads panel data through the console instead,
// which only passes on reads (see bridgePath in the frontend).
const pluginSandbox = "sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads; frame-ancestors 'self'"

// pluginFile serves a file of a plugin package to its page.
func (s *Server) pluginFile(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("path")
	data, err := s.plugins.PageFile(r.PathValue("token"), name)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			http.NotFound(w, r)
			return
		}
		s.internalError(w, err)
		return
	}
	ctype := mime.TypeByExtension(path.Ext(name))
	if ctype == "" {
		ctype = "application/octet-stream"
	}
	h := w.Header()
	h.Set("Content-Security-Policy", pluginSandbox)
	h.Set("X-Frame-Options", "SAMEORIGIN")
	h.Set("Content-Type", ctype)
	h.Set("Cache-Control", "private, max-age=300")
	_, _ = w.Write(data)
}

//go:embed plugin-sdk.js
var pluginSDK []byte

// pluginSDKFile serves the helper a plugin page can load to talk to the
// console.
func (s *Server) pluginSDKFile(w http.ResponseWriter, _ *http.Request) {
	h := w.Header()
	h.Set("Content-Type", "text/javascript; charset=utf-8")
	h.Set("Cache-Control", "no-cache")
	_, _ = w.Write(pluginSDK)
}

//go:embed plugin-ui.css
var pluginUI []byte

// pluginUIFile serves the optional stylesheet that gives plugin pages the
// console's look in both themes.
func (s *Server) pluginUIFile(w http.ResponseWriter, _ *http.Request) {
	h := w.Header()
	h.Set("Content-Type", "text/css; charset=utf-8")
	h.Set("Cache-Control", "no-cache")
	_, _ = w.Write(pluginUI)
}
