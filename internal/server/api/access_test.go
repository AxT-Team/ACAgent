package api

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
	"time"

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

type testEnv struct {
	t       *testing.T
	handler http.Handler
	store   *store.Store
	plugins *plugins.Service
}

func newEnv(t *testing.T) *testEnv {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	h := hub.New()
	pluginSvc := plugins.New(st, t.TempDir(), log)
	if err := pluginSvc.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	static := fstest.MapFS{
		"index.html":    {Data: []byte("<!doctype html><html><head></head><body></body></html>")},
		"assets/app.js": {Data: []byte("console.log(1)")},
	}
	srv := New(&config.Config{}, st, h, monitor.New(st, h, nil, log), files.New(st, log), procmon.New(st, log), pluginSvc,
		auth.NewManager(st, false, nil), notify.NewWorker(st, log), static, log)
	ctx := context.Background()
	for _, u := range []struct{ name, role string }{{"boss", store.RoleAdmin}, {"guest", store.RoleViewer}} {
		if _, err := st.CreateUser(ctx, u.name, auth.HashPassword("password1"), u.role); err != nil {
			t.Fatal(err)
		}
	}
	return &testEnv{t: t, handler: srv.Handler(), store: st, plugins: pluginSvc}
}

func (e *testEnv) login(user string) string {
	e.t.Helper()
	res := e.do("", "POST", "/api/auth/login", `{"username":"`+user+`","password":"password1"}`)
	if res.Code != http.StatusOK {
		e.t.Fatalf("login %s: %d %s", user, res.Code, res.Body)
	}
	for _, c := range res.Result().Cookies() {
		if c.Name == auth.CookieName {
			return c.Value
		}
	}
	e.t.Fatal("no session cookie")
	return ""
}

func (e *testEnv) do(session, method, path, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Requested-With", "acserver")
	if strings.HasPrefix(session, auth.APIKeyPrefix) {
		req.Header.Set("Authorization", "Bearer "+session)
	} else if session != "" {
		req.AddCookie(&http.Cookie{Name: auth.CookieName, Value: session})
	}
	res := httptest.NewRecorder()
	e.handler.ServeHTTP(res, req)
	return res
}

func TestViewerIsReadOnly(t *testing.T) {
	e := newEnv(t)
	guest := e.login("guest")

	for _, c := range []struct{ method, path, body string }{
		{"POST", "/api/agents", `{"name":"x"}`},
		{"DELETE", "/api/agents/abc", ""},
		{"POST", "/api/agents/abc/token", ""},
		{"POST", "/api/monitors", `{"name":"x","type":"push"}`},
		{"PUT", "/api/groups/1", `{}`},
		{"PUT", "/api/status-theme", `{"js":"alert(1)"}`},
		{"POST", "/api/channels", `{"name":"x","type":"webhook"}`},
		{"POST", "/api/channels/1/test", ""},
		{"PUT", "/api/processes/config", `{}`},
		{"POST", "/api/processes/events/handle", `{}`},
		{"POST", "/api/users", `{"username":"x","password":"password1"}`},
		{"PUT", "/api/users/1/role", `{"role":"viewer"}`},
		{"GET", "/api/users", ""},
		{"GET", "/api/database", ""},
		{"PUT", "/api/database/retention", `{}`},
		{"POST", "/api/database/prune", ""},
		{"POST", "/api/database/compact", ""},
	} {
		if res := e.do(guest, c.method, c.path, c.body); res.Code != http.StatusForbidden {
			t.Errorf("viewer %s %s: got %d, want 403", c.method, c.path, res.Code)
		}
	}
	for _, c := range []struct {
		method, path, body string
		want               int
	}{
		{"GET", "/api/agents", "", http.StatusOK},
		{"GET", "/api/groups", "", http.StatusOK},
		{"GET", "/api/channel-types", "", http.StatusOK},
		{"GET", "/api/auth/me", "", http.StatusOK},
		{"PUT", "/api/prefs/overview", `{"a":1}`, http.StatusOK},
		{"POST", "/api/auth/password", `{"current":"wrong","password":"password2"}`, http.StatusBadRequest},
		{"POST", "/api/keys", `{"name":"grafana"}`, http.StatusCreated},
	} {
		if res := e.do(guest, c.method, c.path, c.body); res.Code != c.want {
			t.Errorf("viewer %s %s: got %d, want %d (%s)", c.method, c.path, res.Code, c.want, res.Body)
		}
	}

	var me store.User
	_ = json.Unmarshal(e.do(guest, "GET", "/api/auth/me", "").Body.Bytes(), &me)
	if me.Role != store.RoleViewer {
		t.Fatalf("me: %+v", me)
	}

	// a viewer's API key is read-only as well
	var created struct {
		Key string `json:"key"`
	}
	_ = json.Unmarshal(e.do(guest, "POST", "/api/keys", `{"name":"ci"}`).Body.Bytes(), &created)
	if res := e.do(created.Key, "GET", "/api/agents", ""); res.Code != http.StatusOK {
		t.Fatalf("viewer key read: %d", res.Code)
	}
	if res := e.do(created.Key, "POST", "/api/agents", `{"name":"x"}`); res.Code != http.StatusForbidden {
		t.Fatalf("viewer key write: %d", res.Code)
	}
}

func TestAdminManagesRoles(t *testing.T) {
	e := newEnv(t)
	boss := e.login("boss")
	guest := e.login("guest")

	var users []store.User
	_ = json.Unmarshal(e.do(boss, "GET", "/api/users", "").Body.Bytes(), &users)
	if len(users) != 2 || users[1].Role != store.RoleViewer || users[1].Sessions != 1 || users[1].LastLoginAt == 0 {
		t.Fatalf("users: %+v", users)
	}
	if res := e.do(boss, "PUT", "/api/users/1/role", `{"role":"viewer"}`); res.Code != http.StatusBadRequest {
		t.Fatalf("changing your own role must be refused: %d", res.Code)
	}
	if res := e.do(boss, "PUT", "/api/users/2/role", `{"role":"root"}`); res.Code != http.StatusBadRequest {
		t.Fatalf("unknown role: %d", res.Code)
	}
	if res := e.do(boss, "PUT", "/api/users/2/role", `{"role":"admin"}`); res.Code != http.StatusNoContent {
		t.Fatalf("promote: %d", res.Code)
	}
	// the promotion applies to the existing session immediately
	if res := e.do(guest, "GET", "/api/users", ""); res.Code != http.StatusOK {
		t.Fatalf("promoted session: %d", res.Code)
	}
	if res := e.do(boss, "DELETE", "/api/users/2/sessions", ""); res.Code != http.StatusNoContent {
		t.Fatalf("revoke sessions: %d", res.Code)
	}
	if res := e.do(guest, "GET", "/api/agents", ""); res.Code != http.StatusUnauthorized {
		t.Fatalf("revoked session still works: %d", res.Code)
	}

	res := e.do(boss, "POST", "/api/users", `{"username":"ops","password":"password1"}`)
	var u store.User
	_ = json.Unmarshal(res.Body.Bytes(), &u)
	if res.Code != http.StatusCreated || u.Role != store.RoleViewer {
		t.Fatalf("new accounts default to viewer: %d %+v", res.Code, u)
	}
}

func TestLoginThrottle(t *testing.T) {
	e := newEnv(t)
	attempt := func(password string) *httptest.ResponseRecorder {
		return e.do("", "POST", "/api/auth/login", `{"username":"boss","password":"`+password+`"}`)
	}
	for i := 0; i < 6; i++ {
		if res := attempt("wrong"); res.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d: %d", i, res.Code)
		}
	}
	res := attempt("password1")
	if res.Code != http.StatusTooManyRequests || res.Header().Get("Retry-After") == "" {
		t.Fatalf("blocked attempt: %d %v", res.Code, res.Header())
	}
	if strings.Contains(res.Header().Get("Set-Cookie"), auth.CookieName) {
		t.Fatal("a blocked attempt must not sign in")
	}
	// unknown accounts are throttled the same way
	if res := e.do("", "POST", "/api/auth/login", `{"username":"nobody","password":"x"}`); res.Code != http.StatusTooManyRequests {
		t.Fatalf("unknown user from a blocked address: %d", res.Code)
	}
}

func TestAPIKeyBoundaries(t *testing.T) {
	e := newEnv(t)
	boss := e.login("boss")
	guest := e.login("guest")

	var adminKey, guestKey struct {
		Key    string       `json:"key"`
		APIKey store.APIKey `json:"api_key"`
	}
	_ = json.Unmarshal(e.do(boss, "POST", "/api/keys", `{"name":"ops"}`).Body.Bytes(), &adminKey)
	_ = json.Unmarshal(e.do(guest, "POST", "/api/keys", `{"name":"mine"}`).Body.Bytes(), &guestKey)
	if adminKey.Key == "" || guestKey.Key == "" {
		t.Fatal("keys not created")
	}

	var listed []store.APIKey
	_ = json.Unmarshal(e.do(guest, "GET", "/api/keys", "").Body.Bytes(), &listed)
	if len(listed) != 1 || listed[0].ID != guestKey.APIKey.ID {
		t.Fatalf("viewer must only see own keys: %+v", listed)
	}
	if res := e.do(guest, "DELETE", "/api/keys/"+strconv.FormatInt(adminKey.APIKey.ID, 10), ""); res.Code != http.StatusNotFound {
		t.Fatalf("viewer deleting another account's key: %d", res.Code)
	}
	if res := e.do(adminKey.Key, "GET", "/api/agents", ""); res.Code != http.StatusOK {
		t.Fatalf("admin key must still work: %d", res.Code)
	}

	// keys cannot manage accounts or mint more keys
	for _, c := range []struct{ method, path, body string }{
		{"GET", "/api/keys", ""},
		{"POST", "/api/keys", `{"name":"more"}`},
		{"DELETE", "/api/keys/" + strconv.FormatInt(guestKey.APIKey.ID, 10), ""},
		{"GET", "/api/users", ""},
		{"POST", "/api/users", `{"username":"x","password":"password1"}`},
		{"POST", "/api/auth/password", `{"current":"password1","password":"password2"}`},
	} {
		if res := e.do(adminKey.Key, c.method, c.path, c.body); res.Code != http.StatusForbidden {
			t.Errorf("api key %s %s: got %d, want 403", c.method, c.path, res.Code)
		}
	}

	if res := e.do(guest, "DELETE", "/api/keys/"+strconv.FormatInt(guestKey.APIKey.ID, 10), ""); res.Code != http.StatusNoContent {
		t.Fatalf("viewer deleting own key: %d", res.Code)
	}
	if res := e.do(guestKey.Key, "GET", "/api/agents", ""); res.Code != http.StatusUnauthorized {
		t.Fatalf("revoked key still works: %d", res.Code)
	}
}

func TestDeleteAgentPausesItsMonitors(t *testing.T) {
	e := newEnv(t)
	boss := e.login("boss")
	var created struct {
		Agent struct {
			ID string `json:"id"`
		} `json:"agent"`
	}
	_ = json.Unmarshal(e.do(boss, "POST", "/api/agents", `{"name":"edge"}`).Body.Bytes(), &created)
	id := created.Agent.ID
	if id == "" {
		t.Fatal("agent not created")
	}
	res := e.do(boss, "POST", "/api/monitors", `{"name":"db","type":"tcp","executor":"`+id+`","interval_s":60,"spec":{"host":"10.0.0.5","port":5432}}`)
	if res.Code != http.StatusOK {
		t.Fatalf("create monitor: %d %s", res.Code, res.Body)
	}
	if res := e.do(boss, "DELETE", "/api/agents/"+id, ""); res.Code != http.StatusNoContent {
		t.Fatalf("delete agent: %d", res.Code)
	}
	m, err := e.store.GetMonitor(context.Background(), 1)
	if err != nil {
		t.Fatal(err)
	}
	// probing an internal target from the server instead would change
	// what the monitor means, so it is paused rather than moved
	if m.Enabled || m.Executor != "server" {
		t.Fatalf("monitor after deleting its agent: enabled=%v executor=%q", m.Enabled, m.Executor)
	}
}

func TestChannelsHideSecrets(t *testing.T) {
	e := newEnv(t)
	boss := e.login("boss")
	guest := e.login("guest")

	res := e.do(boss, "POST", "/api/channels", `{"name":"hook","type":"webhook","config":{"url":"https://example.com/h","secret":"s3cret","junk":"x"}}`)
	if res.Code != http.StatusOK || strings.Contains(res.Body.String(), "s3cret") || strings.Contains(res.Body.String(), "junk") {
		t.Fatalf("save: %d %s", res.Code, res.Body)
	}
	if res := e.do(boss, "POST", "/api/channels", `{"name":"bad","type":"webhook","config":{"url":"ftp://x"}}`); res.Code != http.StatusBadRequest {
		t.Fatalf("invalid url accepted: %d", res.Code)
	}
	if res := e.do(boss, "PUT", "/api/channels/1", `{"name":"hook","type":"webhook","config":{"url":"https://example.com/h2","secret":"********"}}`); res.Code != http.StatusOK {
		t.Fatalf("update: %d %s", res.Code, res.Body)
	}
	ch, _ := e.store.GetChannel(context.Background(), 1)
	if ch.Config["secret"] != "s3cret" || ch.Config["url"] != "https://example.com/h2" {
		t.Fatalf("mask must keep the stored secret: %v", ch.Config)
	}
	if body := e.do(guest, "GET", "/api/channels", "").Body.String(); strings.Contains(body, "example.com") {
		t.Fatalf("viewer sees channel settings: %s", body)
	}
}

func TestStatusPageIsolation(t *testing.T) {
	e := newEnv(t)
	boss := e.login("boss")

	page := e.do("", "GET", "/status/demo", "")
	csp := page.Header().Get("Content-Security-Policy")
	if !strings.HasPrefix(csp, "sandbox allow-scripts") || strings.Contains(csp, "allow-same-origin") || !strings.Contains(csp, "frame-ancestors 'self'") {
		t.Fatalf("status page csp: %q", csp)
	}
	console := e.do("", "GET", "/hosts", "")
	if csp := console.Header().Get("Content-Security-Policy"); strings.Contains(csp, "sandbox") || !strings.Contains(csp, "default-src 'self'") {
		t.Fatalf("console csp: %q", csp)
	}
	if console.Header().Get("X-Frame-Options") != "DENY" {
		t.Fatal("console must not be frameable")
	}
	if e.do("", "GET", "/assets/app.js", "").Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatal("assets need CORS for the sandboxed document")
	}
	if e.do("", "GET", "/api/public/status", "").Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatal("public api needs CORS for the sandboxed document")
	}
	if e.do(boss, "GET", "/api/agents", "").Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("private api must not allow cross-origin reads")
	}

	theme := `{"preset":"ocean","accent":"#22aa88","links":[{"label":"官网","url":"https://example.com"}],"sections":["services","summary"],"js":"document.title='x'"}`
	if res := e.do(boss, "PUT", "/api/status-theme", theme); res.Code != http.StatusOK {
		t.Fatalf("save theme: %d %s", res.Code, res.Body)
	}
	var pub struct {
		Theme store.StatusTheme `json:"theme"`
	}
	_ = json.Unmarshal(e.do("", "GET", "/api/public/status", "").Body.Bytes(), &pub)
	if pub.Theme.Preset != "ocean" || pub.Theme.JS == "" || len(pub.Theme.Sections) != 2 {
		t.Fatalf("public theme: %+v", pub.Theme)
	}
}

func TestNormalizeTheme(t *testing.T) {
	bad := []store.StatusTheme{
		{Preset: "hacker"},
		{Accent: "red"},
		{Accent: "#12345g"},
		{Links: []store.StatusLink{{Label: "x", URL: "javascript:alert(1)"}}},
		{Links: []store.StatusLink{{Label: "x", URL: "//evil.example"}}},
		{Links: []store.StatusLink{{Label: "", URL: "https://example.com"}}},
		{LogoURL: "javascript:alert(1)"},
		{LogoURL: "data:text/html;base64,PHNjcmlwdD4="},
		{FaviconURL: "mailto:a@b.c"},
		{Sections: []string{"ads"}},
		{UptimeDays: 7},
		{RefreshS: 5},
		{Title: "a\x00b"},
		{JS: strings.Repeat("x", maxThemeCode+1)},
		{HeaderHTML: strings.Repeat("x", maxThemeHTML+1)},
	}
	for i, th := range bad {
		if err := normalizeTheme(&th); err == nil {
			t.Errorf("case %d: expected error for %+v", i, th)
		}
	}
	good := store.StatusTheme{
		Preset: "terminal", Mode: "dark", Accent: "#00FF88", LogoURL: "data:image/svg+xml;base64,PHN2Zy8+",
		FaviconURL: "/favicon.svg", Announcement: "维护通知\n第二行", UptimeDays: 30, RefreshS: 60,
		Links:    []store.StatusLink{{Label: " 官网 ", URL: "https://example.com"}, {Label: "邮件", URL: "mailto:ops@example.com"}, {}},
		Sections: []string{"nodes", "nodes", "summary"},
		CSS:      "  \n ",
	}
	if err := normalizeTheme(&good); err != nil {
		t.Fatal(err)
	}
	if len(good.Links) != 2 || good.Links[0].Label != "官网" || len(good.Sections) != 2 || good.CSS != "" {
		t.Fatalf("normalized: %+v", good)
	}
}

func TestLatencyEndpoints(t *testing.T) {
	e := newEnv(t)
	boss, guest := e.login("boss"), e.login("guest")
	ctx := context.Background()
	// stored directly: the test server does not run probes
	for _, m := range []*store.Monitor{
		{Name: "web", Type: "http", Executor: "server", IntervalS: 60, Enabled: true},
		{Name: "slow", Type: "tcp", Executor: "server", IntervalS: 3600, Enabled: true},
	} {
		if err := e.store.SaveMonitor(ctx, m); err != nil {
			t.Fatal(err)
		}
	}
	// both results must land in the current minute bucket
	now := time.Now().UnixMilli()
	start := now - now%time.Minute.Milliseconds()
	if err := e.store.InsertMonitorResults(ctx, []store.MonitorResult{
		{MonitorID: 1, TS: now, OK: true, LatencyMs: 40},
		{MonitorID: 1, TS: start, OK: false},
	}); err != nil {
		t.Fatal(err)
	}
	if res := e.do(boss, "POST", "/api/groups", `{"name":"G","slug":"g","monitors":[2,1]}`); res.Code != http.StatusCreated {
		t.Fatalf("create group: %d %s", res.Code, res.Body)
	}

	type doc struct {
		Step   int64   `json:"step"`
		Times  []int64 `json:"times"`
		Series []struct {
			ID     int64      `json:"id"`
			Avg    []*float64 `json:"avg"`
			Checks []int64    `json:"checks"`
			Failed []int64    `json:"failed"`
		} `json:"series"`
	}
	// viewers can read latency like any other monitoring data
	res := e.do(guest, "GET", "/api/monitors/1/latency?range=1h", "")
	if res.Code != http.StatusOK {
		t.Fatalf("monitor latency: %d %s", res.Code, res.Body)
	}
	var one doc
	_ = json.Unmarshal(res.Body.Bytes(), &one)
	if one.Step != time.Minute.Milliseconds() || len(one.Times) != 60 || len(one.Series) != 1 {
		t.Fatalf("1h range: step=%d times=%d series=%d", one.Step, len(one.Times), len(one.Series))
	}
	last := len(one.Times) - 1
	if s := one.Series[0]; s.Checks[last] != 2 || s.Failed[last] != 1 || s.Avg[last] == nil || *s.Avg[last] != 40 {
		t.Fatalf("latest bucket: checks=%v failed=%v avg=%v", s.Checks[last], s.Failed[last], s.Avg[last])
	}

	res = e.do(guest, "GET", "/api/groups/1/latency?range=24h", "")
	if res.Code != http.StatusOK {
		t.Fatalf("group latency: %d %s", res.Code, res.Body)
	}
	var group doc
	_ = json.Unmarshal(res.Body.Bytes(), &group)
	// the hourly monitor widens the buckets, and the group order is kept
	if group.Step != time.Hour.Milliseconds() || len(group.Times) != 24 {
		t.Fatalf("group buckets: step=%d times=%d", group.Step, len(group.Times))
	}
	if len(group.Series) != 2 || group.Series[0].ID != 2 || group.Series[1].ID != 1 {
		t.Fatalf("group series order: %+v", group.Series)
	}

	for _, path := range []string{"/api/monitors/9/latency", "/api/groups/9/latency"} {
		if res := e.do(boss, "GET", path, ""); res.Code != http.StatusNotFound {
			t.Fatalf("%s: %d", path, res.Code)
		}
	}
}

func TestPluginPageRequestsAreReadOnlyViewer(t *testing.T) {
	e := newEnv(t)
	boss := e.login("boss")
	if res := e.do(boss, "POST", "/api/monitors", `{"name":"hb","type":"push","interval_s":60}`); res.Code != http.StatusOK {
		t.Fatalf("create monitor: %d %s", res.Code, res.Body)
	}
	page := func(method, path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(`{}`))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Requested-With", "acserver")
		req.Header.Set(PluginPageHeader, "1")
		req.AddCookie(&http.Cookie{Name: auth.CookieName, Value: boss})
		res := httptest.NewRecorder()
		e.handler.ServeHTTP(res, req)
		return res
	}
	if res := e.do(boss, "GET", "/api/monitors", ""); !strings.Contains(res.Body.String(), "push_token") {
		t.Fatalf("administrator should see the push token: %s", res.Body)
	}
	if res := page("GET", "/api/monitors"); res.Code != http.StatusOK || strings.Contains(res.Body.String(), "push_token") {
		t.Fatalf("plugin page read leaked the push token: %d %s", res.Code, res.Body)
	}
	if res := page("GET", "/api/users"); res.Code != http.StatusForbidden {
		t.Fatalf("plugin page read of users: %d", res.Code)
	}
	for _, c := range []struct{ method, path string }{
		{"POST", "/api/groups"}, {"DELETE", "/api/monitors/1"}, {"POST", "/api/keys"}, {"PUT", "/api/prefs/x"},
	} {
		if res := page(c.method, c.path); res.Code != http.StatusForbidden {
			t.Fatalf("%s %s as plugin page: %d", c.method, c.path, res.Code)
		}
	}
}

func TestDatabaseMaintenance(t *testing.T) {
	e := newEnv(t)
	boss := e.login("boss")

	if res := e.do(boss, "PUT", "/api/database/retention", `{"raw":0,"minute":24,"results":24,"files":24,"events":24}`); res.Code != http.StatusBadRequest {
		t.Fatalf("out of range retention: %d %s", res.Code, res.Body)
	}
	if res := e.do(boss, "PUT", "/api/database/retention", `{"raw":48,"minute":240,"results":720,"files":240,"events":720}`); res.Code != http.StatusNoContent {
		t.Fatalf("set retention: %d %s", res.Code, res.Body)
	}
	var got struct {
		Retention struct{ Raw, Results int64 }
		Custom    bool `json:"retention_custom"`
		Stats     struct {
			Size   int64
			Tables []struct{ Name string }
		}
	}
	res := e.do(boss, "GET", "/api/database", "")
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Retention.Raw != 48 || got.Retention.Results != 720 || !got.Custom || got.Stats.Size == 0 || len(got.Stats.Tables) == 0 {
		t.Fatalf("database: %s", res.Body)
	}
	for _, p := range []string{"/api/database/prune", "/api/database/compact"} {
		if res := e.do(boss, "POST", p, ""); res.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", p, res.Code, res.Body)
		}
	}
	if res := e.do(boss, "DELETE", "/api/database/retention", ""); res.Code != http.StatusNoContent {
		t.Fatalf("reset: %d %s", res.Code, res.Body)
	}
	res = e.do(boss, "GET", "/api/database", "")
	_ = json.Unmarshal(res.Body.Bytes(), &got)
	if got.Retention.Raw != 24 {
		t.Fatalf("after reset: %s", res.Body)
	}
}

func TestMonitorHeadersAreReplacedAndMasked(t *testing.T) {
	e := newEnv(t)
	boss, guest := e.login("boss"), e.login("guest")
	var created struct {
		Agent struct {
			ID string `json:"id"`
		} `json:"agent"`
	}
	_ = json.Unmarshal(e.do(boss, "POST", "/api/agents", `{"name":"edge"}`).Body.Bytes(), &created)
	spec := func(h string) string {
		return `{"name":"cdn","type":"http","executor":"` + created.Agent.ID + `","interval_s":60,"spec":{"url":"https://1.2.3.4/","headers":` + h + `}}`
	}
	if res := e.do(boss, "POST", "/api/monitors", spec(`{"Host":"example.com","X-Token":"s3cret"}`)); res.Code != http.StatusOK {
		t.Fatalf("create: %d %s", res.Code, res.Body)
	}
	if body := e.do(guest, "GET", "/api/monitors", "").Body.String(); strings.Contains(body, "s3cret") {
		t.Fatal("viewer can read header values")
	}
	if res := e.do(boss, "PUT", "/api/monitors/1", spec(`{"X-Token":"`+secretMask+`"}`)); res.Code != http.StatusOK {
		t.Fatalf("update: %d %s", res.Code, res.Body)
	}
	m, err := e.store.GetMonitor(context.Background(), 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(m.Spec.Headers) != 1 || m.Spec.Headers["X-Token"] != "s3cret" {
		t.Fatalf("headers after update: %v", m.Spec.Headers)
	}
}

func TestClearMonitorResultsKeepsMonitor(t *testing.T) {
	e := newEnv(t)
	boss, guest := e.login("boss"), e.login("guest")
	ctx := context.Background()
	for _, name := range []string{"web", "db"} {
		if err := e.store.SaveMonitor(ctx, &store.Monitor{Name: name, Type: "http", Executor: "server", IntervalS: 60, Enabled: true}); err != nil {
			t.Fatal(err)
		}
	}
	now := time.Now().UnixMilli()
	if err := e.store.InsertMonitorResults(ctx, []store.MonitorResult{
		{MonitorID: 1, TS: now - 1000, OK: true, LatencyMs: 40},
		{MonitorID: 1, TS: now, OK: false},
		{MonitorID: 2, TS: now, OK: true, LatencyMs: 10},
	}); err != nil {
		t.Fatal(err)
	}

	if res := e.do(guest, "DELETE", "/api/monitors/1/results", ""); res.Code != http.StatusForbidden {
		t.Fatalf("viewer clear: %d", res.Code)
	}
	if res := e.do(boss, "DELETE", "/api/monitors/9/results", ""); res.Code != http.StatusNotFound {
		t.Fatalf("missing monitor: %d", res.Code)
	}
	res := e.do(boss, "DELETE", "/api/monitors/1/results", "")
	if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), `"deleted":2`) {
		t.Fatalf("clear: %d %s", res.Code, res.Body)
	}

	if m, err := e.store.GetMonitor(ctx, 1); err != nil || m.Name != "web" {
		t.Fatalf("monitor gone: %v %v", m, err)
	}
	if got, _ := e.store.MonitorResults(ctx, 1, 24*time.Hour, 100); len(got) != 0 {
		t.Fatalf("monitor 1 still has %d results", len(got))
	}
	if got, _ := e.store.MonitorResults(ctx, 2, 24*time.Hour, 100); len(got) != 1 {
		t.Fatalf("monitor 2 lost results: %d", len(got))
	}
	if err := e.store.InsertMonitorResults(ctx, []store.MonitorResult{{MonitorID: 1, TS: time.Now().UnixMilli(), OK: true}}); err != nil {
		t.Fatal(err)
	}
	if got, _ := e.store.MonitorResults(ctx, 1, 24*time.Hour, 100); len(got) != 1 {
		t.Fatalf("new check after clear: %d", len(got))
	}
}

func TestStatusServiceOrder(t *testing.T) {
	e := newEnv(t)
	boss := e.login("boss")
	ctx := context.Background()
	for _, name := range []string{"a", "b", "c", "d"} {
		if err := e.store.SaveMonitor(ctx, &store.Monitor{Name: name, Type: "http", Executor: "server", IntervalS: 60, Enabled: true, Public: true}); err != nil {
			t.Fatal(err)
		}
	}
	if res := e.do(boss, "POST", "/api/groups", `{"name":"G","slug":"g","public":true,"monitors":[3,2]}`); res.Code != http.StatusCreated {
		t.Fatalf("create group: %d %s", res.Code, res.Body)
	}
	type doc struct {
		Monitors []struct {
			ID   int64  `json:"id"`
			Name string `json:"name"`
		} `json:"monitors"`
		Groups []struct {
			ID       int64 `json:"id"`
			Monitors []int `json:"monitors"`
		} `json:"service_groups"`
	}
	get := func(session, path string) (doc, string) {
		t.Helper()
		var d doc
		res := e.do(session, "GET", path, "")
		if res.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", path, res.Code, res.Body)
		}
		_ = json.Unmarshal(res.Body.Bytes(), &d)
		names := ""
		for _, m := range d.Monitors {
			names += m.Name
		}
		return d, names
	}

	if d, names := get("", "/api/public/status"); names != "cbad" || len(d.Groups) != 1 || !slices.Equal(d.Groups[0].Monitors, []int{0, 1}) {
		t.Fatalf("default layout: %s %+v", names, d.Groups)
	}
	if res := e.do(boss, "PUT", "/api/status-theme", `{"service_order":["x:1"]}`); res.Code != http.StatusBadRequest {
		t.Fatalf("bad key: %d", res.Code)
	}
	if res := e.do(boss, "PUT", "/api/status-theme", `{"service_order":["m:4","g:1","m:1","m:4"]}`); res.Code != http.StatusOK {
		t.Fatalf("save order: %d %s", res.Code, res.Body)
	}
	d, names := get("", "/api/public/status")
	if names != "dcba" || !slices.Equal(d.Groups[0].Monitors, []int{1, 2}) {
		t.Fatalf("ordered layout: %s %+v", names, d.Groups)
	}
	if d.Monitors[0].ID != 0 || d.Groups[0].ID != 0 {
		t.Fatal("public page must not carry ids")
	}
	if d, names := get(boss, "/api/status-theme/preview"); names != "cbad" || d.Monitors[0].ID != 3 || d.Groups[0].ID != 1 {
		t.Fatalf("preview keeps the usual order, with ids: %s %+v", names, d)
	}

	if _, names := get("", "/api/public/status/g"); names != "cb" {
		t.Fatalf("group default order: %s", names)
	}
	if res := e.do(boss, "PUT", "/api/groups/1", `{"name":"G","slug":"g","public":true,"monitors":[3,2],"theme":{"service_order":["m:2"]}}`); res.Code != http.StatusOK {
		t.Fatalf("save group order: %d %s", res.Code, res.Body)
	}
	if _, names := get("", "/api/public/status/g"); names != "bc" {
		t.Fatalf("group order: %s", names)
	}
}

func TestStatusChecksAndZone(t *testing.T) {
	e := newEnv(t)
	boss := e.login("boss")
	ctx := context.Background()
	if err := e.store.SaveMonitor(ctx, &store.Monitor{Name: "a", Type: "http", Executor: "server", IntervalS: 60, Enabled: true, Public: true}); err != nil {
		t.Fatal(err)
	}
	const day = int64(24 * time.Hour / time.Millisecond)
	off := int64(8 * time.Hour / time.Millisecond)
	now := time.Now().UnixMilli()
	midnight := (now+off)/day*day - off // today's midnight at UTC+8
	for _, r := range []store.MonitorResult{
		{MonitorID: 1, TS: midnight - 1, OK: false},
		{MonitorID: 1, TS: midnight, OK: true},
		{MonitorID: 1, TS: now - 1000, OK: true},
	} {
		if err := e.store.InsertMonitorResult(ctx, r); err != nil {
			t.Fatal(err)
		}
	}
	var d struct {
		Monitors []struct {
			Checks []struct {
				TS int64 `json:"ts"`
				OK bool  `json:"ok"`
			} `json:"checks"`
			Days []store.DayUptime `json:"days"`
		} `json:"monitors"`
	}
	res := e.do("", "GET", "/api/public/status?tz=480", "")
	if res.Code != http.StatusOK {
		t.Fatalf("status: %d %s", res.Code, res.Body)
	}
	_ = json.Unmarshal(res.Body.Bytes(), &d)
	m := d.Monitors[0]
	if n := len(m.Checks); n != 3 || m.Checks[0].OK || m.Checks[n-1].TS != now-1000 {
		t.Fatalf("checks, oldest first: %+v", m.Checks)
	}
	last, prev := m.Days[len(m.Days)-1], m.Days[len(m.Days)-2]
	if last.Day != midnight || last.Total != 2 || last.OK != 2 || prev.Total != 1 || prev.OK != 0 {
		t.Fatalf("days at UTC+8: %+v %+v", prev, last)
	}

	if res := e.do(boss, "PUT", "/api/status-theme", `{"bar_mode":"hourly"}`); res.Code != http.StatusBadRequest {
		t.Fatalf("bad bar mode: %d", res.Code)
	}
	if res := e.do(boss, "PUT", "/api/status-theme", `{"bar_mode":"daily"}`); res.Code != http.StatusOK {
		t.Fatalf("save bar mode: %d %s", res.Code, res.Body)
	}
}

func TestNestedGroups(t *testing.T) {
	e := newEnv(t)
	boss := e.login("boss")
	ctx := context.Background()
	for _, name := range []string{"a", "b", "c"} {
		if err := e.store.SaveMonitor(ctx, &store.Monitor{Name: name, Type: "http", Executor: "server", IntervalS: 60, Enabled: true}); err != nil {
			t.Fatal(err)
		}
	}
	for _, body := range []string{
		`{"name":"P","slug":"p","public":true,"monitors":[1]}`,
		`{"name":"C","slug":"c","public":false,"monitors":[2,3]}`,
	} {
		if res := e.do(boss, "POST", "/api/groups", body); res.Code != http.StatusCreated {
			t.Fatalf("create group: %d %s", res.Code, res.Body)
		}
	}
	if res := e.do(boss, "PUT", "/api/groups/1", `{"name":"P","slug":"p","public":true,"monitors":[1],"groups":[2,2,1,99]}`); res.Code != http.StatusOK {
		t.Fatalf("include group: %d %s", res.Code, res.Body)
	} else if !strings.Contains(res.Body.String(), `"groups":[2]`) {
		t.Fatalf("members not cleaned: %s", res.Body)
	}

	type doc struct {
		Monitors []struct {
			Name string `json:"name"`
		} `json:"monitors"`
		Groups []struct {
			ID       int64  `json:"id"`
			Name     string `json:"name"`
			Monitors []int  `json:"monitors"`
		} `json:"service_groups"`
	}
	get := func(session, path string) (doc, string) {
		t.Helper()
		var d doc
		res := e.do(session, "GET", path, "")
		if res.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", path, res.Code, res.Body)
		}
		_ = json.Unmarshal(res.Body.Bytes(), &d)
		names := ""
		for _, m := range d.Monitors {
			names += m.Name
		}
		return d, names
	}
	d, names := get("", "/api/public/status/p")
	if names != "bca" || len(d.Groups) != 1 || d.Groups[0].Name != "C" || !slices.Equal(d.Groups[0].Monitors, []int{0, 1}) {
		t.Fatalf("nested layout: %s %+v", names, d.Groups)
	}
	if d.Groups[0].ID != 0 {
		t.Fatal("public page must not carry ids")
	}
	if d, _ := get(boss, "/api/groups/1/status"); len(d.Groups) != 1 || d.Groups[0].ID != 2 {
		t.Fatalf("preview: %+v", d.Groups)
	}
	if res := e.do(boss, "PUT", "/api/groups/1", `{"name":"P","slug":"p","public":true,"monitors":[1],"groups":[2],"theme":{"service_order":["m:1","g:2"]}}`); res.Code != http.StatusOK {
		t.Fatalf("save order: %d %s", res.Code, res.Body)
	}
	if _, names := get("", "/api/public/status/p"); names != "abc" {
		t.Fatalf("ordered: %s", names)
	}

	// one level only, which also rules out cycles
	if res := e.do(boss, "PUT", "/api/groups/2", `{"name":"C","slug":"c","monitors":[2,3],"groups":[1]}`); res.Code != http.StatusBadRequest {
		t.Fatalf("included group took a group: %d", res.Code)
	}
	if res := e.do(boss, "POST", "/api/groups", `{"name":"X","slug":"x","groups":[1]}`); res.Code != http.StatusBadRequest {
		t.Fatalf("group with groups was included: %d", res.Code)
	}

	if res := e.do(boss, "DELETE", "/api/groups/2", ""); res.Code != http.StatusNoContent {
		t.Fatalf("delete: %d", res.Code)
	}
	if d, names := get("", "/api/public/status/p"); names != "a" || len(d.Groups) != 0 {
		t.Fatalf("after delete: %s %+v", names, d.Groups)
	}
}
