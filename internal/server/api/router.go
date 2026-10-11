// Package api serves the JSON REST API, the browser WebSocket and the
// embedded frontend.
package api

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"strings"

	"github.com/AxT-Team/ACAgent/internal/server/auth"
	"github.com/AxT-Team/ACAgent/internal/server/config"
	"github.com/AxT-Team/ACAgent/internal/server/hub"
	"github.com/AxT-Team/ACAgent/internal/server/monitor"
	"github.com/AxT-Team/ACAgent/internal/server/notify"
	"github.com/AxT-Team/ACAgent/internal/server/store"
)

const maxBodySize = 1 << 20

type Server struct {
	cfg      *config.Config
	store    *store.Store
	hub      *hub.Hub
	monitors *monitor.Service
	auth     *auth.Manager
	notifier *notify.Worker
	static   fs.FS
	log      *slog.Logger
}

func New(cfg *config.Config, st *store.Store, h *hub.Hub, m *monitor.Service, a *auth.Manager, n *notify.Worker, static fs.FS, log *slog.Logger) *Server {
	return &Server{cfg: cfg, store: st, hub: h, monitors: m, auth: a, notifier: n, static: static, log: log}
}

func (s *Server) Handler() http.Handler {
	public := http.NewServeMux()
	public.HandleFunc("POST /api/auth/login", s.login)
	public.HandleFunc("POST /api/auth/logout", s.logout)
	public.HandleFunc("GET /api/public/status", s.publicStatus)
	public.HandleFunc("GET /api/push/{token}", s.push)
	public.HandleFunc("POST /api/push/{token}", s.push)

	private := http.NewServeMux()
	private.HandleFunc("GET /api/auth/me", s.me)
	private.HandleFunc("GET /api/overview", s.overview)
	private.HandleFunc("GET /api/ws", s.browserWS)

	private.HandleFunc("GET /api/agents", s.listAgents)
	private.HandleFunc("POST /api/agents", s.createAgent)
	private.HandleFunc("GET /api/agents/{id}", s.getAgent)
	private.HandleFunc("PATCH /api/agents/{id}", s.patchAgent)
	private.HandleFunc("DELETE /api/agents/{id}", s.deleteAgent)
	private.HandleFunc("POST /api/agents/{id}/token", s.rotateAgentToken)
	private.HandleFunc("GET /api/agents/{id}/metrics", s.agentMetrics)
	private.HandleFunc("POST /api/agents/{id}/boost", s.boostAgent)

	private.HandleFunc("GET /api/monitors", s.listMonitors)
	private.HandleFunc("POST /api/monitors", s.saveMonitor)
	private.HandleFunc("PUT /api/monitors/{id}", s.saveMonitor)
	private.HandleFunc("DELETE /api/monitors/{id}", s.deleteMonitor)
	private.HandleFunc("GET /api/monitors/{id}/results", s.monitorResults)

	private.HandleFunc("GET /api/alert-rules", s.listRules)
	private.HandleFunc("POST /api/alert-rules", s.saveRule)
	private.HandleFunc("PUT /api/alert-rules/{id}", s.saveRule)
	private.HandleFunc("DELETE /api/alert-rules/{id}", s.deleteRule)
	private.HandleFunc("GET /api/alerts", s.listEvents)

	private.HandleFunc("GET /api/channels", s.listChannels)
	private.HandleFunc("POST /api/channels", s.saveChannel)
	private.HandleFunc("PUT /api/channels/{id}", s.saveChannel)
	private.HandleFunc("DELETE /api/channels/{id}", s.deleteChannel)
	private.HandleFunc("POST /api/channels/{id}/test", s.testChannel)

	root := http.NewServeMux()
	root.Handle("/api/auth/login", public)
	root.Handle("/api/auth/logout", public)
	root.Handle("/api/public/", public)
	root.Handle("/api/push/", public)
	root.Handle("/api/", s.auth.Require(private))
	root.Handle("/", s.spa())
	return securityHeaders(root)
}

// ClientIP returns the caller address, honoring proxy headers when the
// server is configured to sit behind a trusted proxy or CDN.
func (s *Server) ClientIP(r *http.Request) string {
	if s.cfg.TrustProxy {
		for _, h := range []string{"CF-Connecting-IP", "X-Real-IP", "X-Forwarded-For"} {
			if v := r.Header.Get(h); v != "" {
				return strings.TrimSpace(strings.Split(v, ",")[0])
			}
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func (s *Server) spa() http.Handler {
	files := http.FileServerFS(s.static)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := strings.TrimPrefix(r.URL.Path, "/")
		if path != "" {
			if _, err := fs.Stat(s.static, path); err == nil {
				if strings.HasPrefix(path, "assets/") {
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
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
		h.Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:")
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
