// Package api serves the JSON REST API, the browser WebSocket and the
// embedded frontend.
package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	acagent "github.com/AxT-Team/ACAgent"
	"github.com/AxT-Team/ACAgent/internal/server/auth"
	"github.com/AxT-Team/ACAgent/internal/server/config"
	"github.com/AxT-Team/ACAgent/internal/server/files"
	"github.com/AxT-Team/ACAgent/internal/server/hub"
	"github.com/AxT-Team/ACAgent/internal/server/monitor"
	"github.com/AxT-Team/ACAgent/internal/server/notify"
	"github.com/AxT-Team/ACAgent/internal/server/plugins"
	"github.com/AxT-Team/ACAgent/internal/server/procmon"
	"github.com/AxT-Team/ACAgent/internal/server/store"
)

const maxBodySize = 1 << 20

type Server struct {
	cfg      *config.Config
	store    *store.Store
	hub      *hub.Hub
	monitors *monitor.Service
	files    *files.Service
	procs    *procmon.Service
	plugins  *plugins.Service
	auth     *auth.Manager
	notifier *notify.Worker
	static   fs.FS
	log      *slog.Logger
	domains  atomic.Pointer[map[string]string] // status domain -> group slug
	throttle *auth.Throttle                    // password guessing
	started  time.Time

	// Version is the build version shown on the settings page.
	Version string
}

func New(cfg *config.Config, st *store.Store, h *hub.Hub, m *monitor.Service, f *files.Service, p *procmon.Service, pl *plugins.Service, a *auth.Manager, n *notify.Worker, static fs.FS, log *slog.Logger) *Server {
	return &Server{cfg: cfg, store: st, hub: h, monitors: m, files: f, procs: p, plugins: pl, auth: a, notifier: n, static: static, log: log, throttle: auth.NewThrottle(), started: time.Now(), Version: "dev"}
}

func (s *Server) Handler() http.Handler {
	s.reloadDomains(context.Background())

	public := http.NewServeMux()
	public.HandleFunc("POST /api/auth/login", s.login)
	public.HandleFunc("POST /api/auth/logout", s.logout)
	public.HandleFunc("GET /api/public/status", s.publicStatus)
	public.HandleFunc("GET /api/public/status/{slug}", s.groupStatus)
	public.HandleFunc("GET /api/public/plugin-sdk.js", s.pluginSDKFile)
	public.HandleFunc("GET /api/public/plugin-ui.css", s.pluginUIFile)
	public.HandleFunc("GET /api/public/plugin/{token}/{path...}", s.pluginFile)
	public.HandleFunc("GET /api/push/{token}", s.push)
	public.HandleFunc("POST /api/push/{token}", s.push)

	private := http.NewServeMux()
	route := func(pattern string, h http.HandlerFunc) { private.HandleFunc(pattern, guard(pattern, h)) }
	route("GET /api/auth/me", s.me)
	route("POST /api/auth/password", s.changePassword)
	route("GET /api/overview", s.overview)
	route("GET /api/about", s.about)
	route("PUT /api/notify-lang", s.setNotifyLang)
	route("GET /api/database", s.database)
	route("PUT /api/database/retention", s.setRetention)
	route("DELETE /api/database/retention", s.resetRetention)
	route("POST /api/database/prune", s.pruneDatabase)
	route("POST /api/database/compact", s.compactDatabase)
	route("GET /api/ws", s.browserWS)
	route("GET /api/prefs/{key}", s.getPref)
	route("PUT /api/prefs/{key}", s.putPref)

	route("GET /api/agents", s.listAgents)
	route("POST /api/agents", s.createAgent)
	route("GET /api/agents/{id}", s.getAgent)
	route("PATCH /api/agents/{id}", s.patchAgent)
	route("DELETE /api/agents/{id}", s.deleteAgent)
	route("POST /api/agents/{id}/token", s.rotateAgentToken)
	route("GET /api/agents/{id}/metrics", s.agentMetrics)
	route("POST /api/agents/{id}/boost", s.boostAgent)

	route("GET /api/monitors", s.listMonitors)
	route("POST /api/monitors", s.saveMonitor)
	route("PUT /api/monitors/{id}", s.saveMonitor)
	route("DELETE /api/monitors/{id}", s.deleteMonitor)
	route("GET /api/monitors/{id}/results", s.monitorResults)
	route("DELETE /api/monitors/{id}/results", s.clearMonitorResults)
	route("GET /api/monitors/{id}/latency", s.monitorLatency)

	route("GET /api/files", s.listFileWatches)
	route("POST /api/files", s.saveFileWatch)
	route("PUT /api/files/{id}", s.saveFileWatch)
	route("DELETE /api/files/{id}", s.deleteFileWatch)
	route("GET /api/files/{id}/results", s.fileResults)

	route("GET /api/processes/config", s.processConfig)
	route("PUT /api/processes/config", s.saveProcessConfig)
	route("GET /api/processes/hosts", s.processHosts)
	route("GET /api/processes/hosts/{id}", s.processSnapshot)
	route("POST /api/processes/hosts/{id}/baseline", s.processBaseline)
	route("GET /api/processes/whitelist", s.listProcessRules)
	route("POST /api/processes/whitelist", s.addProcessRule)
	route("DELETE /api/processes/whitelist/{id}", s.deleteProcessRule)
	route("GET /api/processes/events", s.listProcessEvents)
	route("POST /api/processes/events/handle", s.handleProcessEvents)
	route("POST /api/processes/events/{id}/allow", s.allowProcessEvent)

	route("GET /api/plugins", s.listPlugins)
	route("GET /api/plugins/store", s.pluginStore)
	route("PUT /api/plugins/store", s.setPluginStore)
	route("POST /api/plugins/install", s.installPlugin)
	route("POST /api/plugins/upload", s.uploadPlugin)
	route("PUT /api/plugins/{id}", s.updatePlugin)
	route("DELETE /api/plugins/{id}", s.deletePlugin)
	route("GET /api/plugins/{id}/reports", s.pluginReports)

	route("GET /api/alert-rules", s.listRules)
	route("POST /api/alert-rules", s.saveRule)
	route("PUT /api/alert-rules/{id}", s.saveRule)
	route("DELETE /api/alert-rules/{id}", s.deleteRule)
	route("GET /api/alerts", s.listEvents)

	route("GET /api/channel-types", s.channelTypes)
	route("GET /api/channels", s.listChannels)
	route("POST /api/channels", s.saveChannel)
	route("PUT /api/channels/{id}", s.saveChannel)
	route("DELETE /api/channels/{id}", s.deleteChannel)
	route("POST /api/channels/{id}/test", s.testChannel)

	route("GET /api/groups", s.listGroups)
	route("POST /api/groups", s.saveGroup)
	route("PUT /api/groups/{id}", s.saveGroup)
	route("DELETE /api/groups/{id}", s.deleteGroup)
	route("GET /api/groups/{id}/status", s.groupPreview)
	route("GET /api/groups/{id}/latency", s.groupLatency)
	route("GET /api/status-theme", s.getStatusTheme)
	route("GET /api/status-theme/preview", s.statusThemePreview)
	route("PUT /api/status-theme", s.putStatusTheme)

	route("GET /api/users", s.listUsers)
	route("POST /api/users", s.createUser)
	route("PUT /api/users/{id}/password", s.resetUserPassword)
	route("PUT /api/users/{id}/role", s.setUserRole)
	route("DELETE /api/users/{id}/sessions", s.revokeUserSessions)
	route("DELETE /api/users/{id}", s.deleteUser)

	route("GET /api/keys", s.listKeys)
	route("POST /api/keys", s.createKey)
	route("DELETE /api/keys/{id}", s.deleteKey)

	root := http.NewServeMux()
	root.Handle("/api/auth/login", public)
	root.Handle("/api/auth/logout", public)
	root.Handle("/api/public/", publicCORS(public))
	root.Handle("/api/push/", public)
	root.Handle("/api/", s.auth.Require(pluginPageReads(private)))
	root.HandleFunc("GET /install.sh", script(acagent.InstallSh))
	root.HandleFunc("GET /install.ps1", script(acagent.InstallPs1))
	root.Handle("/", s.spa())
	return securityHeaders(s.statusDomains(root))
}

// Access control. GET routes are open to every signed-in account; any
// other method needs an administrator unless it is listed in viewerWrites.
// adminReads lists GET routes that are administrator-only as well. A new
// route that changes something is therefore administrator-only unless it
// is deliberately added here.
var (
	viewerWrites = map[string]bool{
		"POST /api/auth/password":     true,
		"PUT /api/prefs/{key}":        true,
		"POST /api/keys":              true, // a key inherits its owner's role
		"DELETE /api/keys/{id}":       true, // own keys only, checked in the handler
		"POST /api/agents/{id}/boost": true, // faster reporting while a host page is open
	}
	adminReads = map[string]bool{
		"GET /api/users":         true,
		"GET /api/database":      true,
		"GET /api/plugins/store": true, // makes the server fetch the index
	}
)

func guard(pattern string, h http.HandlerFunc) http.HandlerFunc {
	method, _, _ := strings.Cut(pattern, " ")
	if (method == http.MethodGet && !adminReads[pattern]) || viewerWrites[pattern] {
		return h
	}
	return func(w http.ResponseWriter, r *http.Request) {
		if !auth.UserFrom(r.Context()).IsAdmin() {
			writeError(w, http.StatusForbidden, "只读账户不能执行此操作，需要管理员权限")
			return
		}
		h(w, r)
	}
}

// PluginPageHeader marks a request the console makes on behalf of a plugin
// page. Such a request is answered as a read-only account would be,
// whoever is signed in: GET only, and with the fields hidden that viewers
// do not see (monitor request headers and push tokens, channel settings).
// The page itself cannot send it: it has no session.
const PluginPageHeader = "X-Acagent-Plugin-Page"

func pluginPageReads(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get(PluginPageHeader) == "" {
			next.ServeHTTP(w, r)
			return
		}
		if r.Method != http.MethodGet {
			writeError(w, http.StatusForbidden, "plugin pages are read-only")
			return
		}
		next.ServeHTTP(w, r.WithContext(auth.AsViewer(r.Context())))
	})
}

func isAdmin(r *http.Request) bool {
	return auth.UserFrom(r.Context()).IsAdmin()
}

// publicCORS lets status pages read the public API. They are served in a
// sandbox with an opaque origin (see statusDocument), so their requests are
// cross-origin; the data is public and no credentials are involved.
func publicCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		next.ServeHTTP(w, r)
	})
}

// ClientIP returns the caller address. Forwarding headers are only read
// when the request arrives from a trusted proxy, so a direct caller cannot
// pick its own address.
func (s *Server) ClientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	if !s.cfg.TrustedProxy(host) {
		return host
	}
	// set by the proxy itself, replacing whatever the client sent
	for _, h := range []string{"CF-Connecting-IP", "X-Real-IP"} {
		if ip := parseIP(r.Header.Get(h)); ip != "" {
			return ip
		}
	}
	// proxies append to X-Forwarded-For, so the first entries are whatever
	// the client sent: take the last address that is not a proxy
	hops := strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"), ","), ",")
	for i := len(hops) - 1; i >= 0; i-- {
		ip := parseIP(hops[i])
		if ip == "" {
			break
		}
		if !s.cfg.TrustedProxy(ip) {
			return ip
		}
	}
	return host
}

func parseIP(raw string) string {
	addr, err := netip.ParseAddr(strings.TrimSpace(raw))
	if err != nil {
		return ""
	}
	return addr.Unmap().WithZone("").String()
}

// script serves an install script embedded from the repository root.
func script(body []byte) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = w.Write(body)
	}
}

func (s *Server) spa() http.Handler {
	files := http.FileServerFS(s.static)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := strings.TrimPrefix(r.URL.Path, "/")
		if path != "" {
			if _, err := fs.Stat(s.static, path); err == nil {
				if strings.HasPrefix(path, "assets/") {
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
					// sandboxed status pages load the bundle from an opaque origin
					w.Header().Set("Access-Control-Allow-Origin", "*")
				}
				files.ServeHTTP(w, r)
				return
			}
		}
		data, err := fs.ReadFile(s.static, "index.html")
		if err != nil {
			http.Error(w, "frontend not built, run `make web`", http.StatusNotFound)
			return
		}
		// on a status-page domain every route renders that group's page;
		// slugs are validated on save, so it is safe to embed
		slug := s.domainSlug(r)
		if slug != "" {
			data = bytes.Replace(data, []byte("<head>"), []byte(`<head><meta name="acagent-status" content="`+slug+`">`), 1)
		}
		if slug != "" || isStatusPath(r.URL.Path) {
			s.statusDocument(w, r)
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = w.Write(data)
	})
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-src 'self'")
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func (s *Server) internalError(w http.ResponseWriter, err error) {
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	s.log.Error("api error", "err", err)
	writeError(w, http.StatusInternalServerError, "internal error")
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxBodySize)
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json: "+err.Error())
		return false
	}
	return true
}

func pathID(r *http.Request) (int64, bool) {
	raw := r.PathValue("id")
	if raw == "" {
		return 0, true
	}
	id, err := strconv.ParseInt(raw, 10, 64)
	return id, err == nil
}
