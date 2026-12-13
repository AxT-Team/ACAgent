package api

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"

	"github.com/AxT-Team/ACAgent/internal/server/store"
)

var (
	slugPattern   = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$`)
	domainPattern = regexp.MustCompile(`^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$`)
)

// normalizeDomain accepts "status.example.com", a pasted URL or an empty
// string, and returns the bare lower-case host.
func normalizeDomain(raw string) string {
	d := strings.ToLower(strings.TrimSpace(raw))
	d = strings.TrimPrefix(strings.TrimPrefix(d, "https://"), "http://")
	if i := strings.IndexAny(d, "/?#"); i >= 0 {
		d = d[:i]
	}
	if h, _, err := net.SplitHostPort(d); err == nil {
		d = h
	}
	return strings.TrimSuffix(d, ".")
}

// requestHost is the host the visitor typed, without the port.
func (s *Server) requestHost(r *http.Request) string {
	h := r.Host
	if s.cfg.TrustedProxy(r.RemoteAddr) {
		if v := r.Header.Get("X-Forwarded-Host"); v != "" {
			h = strings.TrimSpace(strings.Split(v, ",")[0])
		}
	}
	return normalizeDomain(h)
}

func (s *Server) reloadDomains(ctx context.Context) {
	m, err := s.store.GroupDomains(ctx)
	if err != nil {
		s.log.Error("load status domains", "err", err)
		return
	}
	s.domains.Store(&m)
}

// domainSlug returns the status group bound to the request's host, if any.
func (s *Server) domainSlug(r *http.Request) string {
	m := s.domains.Load()
	if m == nil || len(*m) == 0 {
		return ""
	}
	return (*m)[s.requestHost(r)]
}

// statusDomains keeps a status-page domain public-only: the console and
// its private API are not reachable through it.
func (s *Server) statusDomains(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.domainSlug(r) != "" && strings.HasPrefix(r.URL.Path, "/api/") &&
			!strings.HasPrefix(r.URL.Path, "/api/public/") && !strings.HasPrefix(r.URL.Path, "/api/push/") {
			writeError(w, http.StatusNotFound, "not found")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) listGroups(w http.ResponseWriter, r *http.Request) {
	groups, err := s.store.ListGroups(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, groups)
}

func (s *Server) saveGroup(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	var g store.StatusGroup
	if !readJSON(w, r, &g) {
		return
	}
	g.ID = id
	g.Name = strings.TrimSpace(g.Name)
	g.Slug = strings.ToLower(strings.TrimSpace(g.Slug))
	g.Description = strings.TrimSpace(g.Description)
	g.Domain = normalizeDomain(g.Domain)
	switch {
	case g.Name == "" || len([]rune(g.Name)) > 64:
		writeError(w, http.StatusBadRequest, "名称为 1–64 个字符")
		return
	case !slugPattern.MatchString(g.Slug):
		writeError(w, http.StatusBadRequest, "路径只能包含小写字母、数字和短横线")
		return
	case len([]rune(g.Description)) > 500:
		writeError(w, http.StatusBadRequest, "描述最多 500 个字符")
		return
	case g.Domain != "" && !domainPattern.MatchString(g.Domain):
		writeError(w, http.StatusBadRequest, "域名格式不正确，例如 status.example.com")
		return
	}
	if u, err := url.Parse(s.cfg.PublicURL); err == nil && g.Domain != "" && strings.EqualFold(u.Hostname(), g.Domain) {
		writeError(w, http.StatusBadRequest, "不能使用控制台本身的域名")
		return
	}
	if err := normalizeTheme(&g.Theme); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	// keep only members that exist, in the given order, without duplicates
	agents, err := s.store.ListAgents(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	monitors, err := s.store.ListMonitors(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	knownAgent := map[string]bool{}
	for _, a := range agents {
		knownAgent[a.ID] = true
	}
	knownMon := map[int64]bool{}
	for _, m := range monitors {
		knownMon[m.ID] = true
	}
	var keepA []string
	for _, a := range g.Agents {
		if knownAgent[a] && !slices.Contains(keepA, a) {
			keepA = append(keepA, a)
		}
	}
	var keepM []int64
	for _, m := range g.Monitors {
		if knownMon[m] && !slices.Contains(keepM, m) {
			keepM = append(keepM, m)
		}
	}
	g.Agents, g.Monitors = keepA, keepM

	if err := s.store.SaveGroup(r.Context(), &g); err != nil {
		if errors.Is(err, store.ErrConflict) {
			writeError(w, http.StatusConflict, "路径或域名已被其他分组使用")
			return
		}
		s.internalError(w, err)
		return
	}
	s.reloadDomains(r.Context())
	saved, err := s.store.GetGroup(r.Context(), g.ID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	status := http.StatusOK
	if id == 0 {
		status = http.StatusCreated
	}
	writeJSON(w, status, saved)
}

func (s *Server) deleteGroup(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	if err := s.store.DeleteGroup(r.Context(), id); err != nil {
		s.internalError(w, err)
		return
	}
	s.reloadDomains(r.Context())
	w.WriteHeader(http.StatusNoContent)
}

// groupStatus is the public status page of one group.
func (s *Server) groupStatus(w http.ResponseWriter, r *http.Request) {
	g, err := s.store.GroupBySlug(r.Context(), r.PathValue("slug"))
	if err != nil || !g.Public {
		writeError(w, http.StatusNotFound, "status page not found")
		return
	}
	s.writeGroupStatus(w, r, g, false)
}

// groupPreview is the status document of any group, public or not, for the
// status page designer in the console.
func (s *Server) groupPreview(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	g, err := s.store.GetGroup(r.Context(), id)
	if err != nil {
		s.internalError(w, err)
		return
	}
	s.writeGroupStatus(w, r, g, true)
}

func (s *Server) writeGroupStatus(w http.ResponseWriter, r *http.Request, g *store.StatusGroup, withIDs bool) {
	all, err := s.store.ListAgents(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	byID := map[string]*store.Agent{}
	for _, a := range all {
		byID[a.ID] = a
	}
	agents := make([]*store.Agent, 0, len(g.Agents))
	for _, id := range g.Agents {
		if a := byID[id]; a != nil {
			agents = append(agents, a)
		}
	}
	views, err := s.monitorViews(r, func(m *store.Monitor) bool { return slices.Contains(g.Monitors, m.ID) })
	if err != nil {
		s.internalError(w, err)
		return
	}
	slices.SortStableFunc(views, func(a, b monitorView) int {
		return slices.Index(g.Monitors, a.ID) - slices.Index(g.Monitors, b.ID)
	})
	// the designer's preview applies the order being edited itself
	if !withIDs {
		slices.SortStableFunc(views, func(a, b monitorView) int {
			return serviceRank(g.Theme.ServiceOrder, monitorKey(a.ID)) - serviceRank(g.Theme.ServiceOrder, monitorKey(b.ID))
		})
	}
	payload, err := s.statusPayload(r, agents, views, withIDs)
	if err != nil {
		s.internalError(w, err)
		return
	}
	payload["group"] = map[string]string{"name": g.Name, "slug": g.Slug, "description": g.Description}
	payload["theme"] = g.Theme
	writeJSON(w, http.StatusOK, payload)
}
