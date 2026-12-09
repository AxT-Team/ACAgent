package api

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/AxT-Team/ACAgent/internal/plugin"
	"github.com/AxT-Team/ACAgent/internal/server/auth"
	"github.com/AxT-Team/ACAgent/internal/server/store"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

func testPackage(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, body := range map[string]string{
		plugin.ManifestName: `{"name":"demo","version":"1","command":{"*":["sh","run.sh"]},"page":"page.html"}`,
		"run.sh":            "echo {}",
		"page.html":         "<script>1</script>",
	} {
		w, _ := zw.Create(name)
		_, _ = w.Write([]byte(body))
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func (e *testEnv) upload(session, query string, data []byte) *httptest.ResponseRecorder {
	req := httptest.NewRequest("POST", "/api/plugins/upload"+query, bytes.NewReader(data))
	req.Header.Set("X-Requested-With", "acserver")
	req.AddCookie(&http.Cookie{Name: auth.CookieName, Value: session})
	res := httptest.NewRecorder()
	e.handler.ServeHTTP(res, req)
	return res
}

func TestPluginInstallAndSendNeedAdminAndAcknowledgement(t *testing.T) {
	e := newEnv(t)
	admin, viewer := e.login("boss"), e.login("guest")
	data := testPackage(t)
	id := plugin.ID(data)
	if err := e.store.CreateAgent(context.Background(), "a1", "edge", "", "hash"); err != nil {
		t.Fatal(err)
	}

	if res := e.upload(viewer, "?accept_risk=1", data); res.Code != http.StatusForbidden {
		t.Fatalf("viewer upload: %d", res.Code)
	}
	if res := e.upload(admin, "", data); res.Code != http.StatusBadRequest {
		t.Fatalf("upload without acknowledgement: %d", res.Code)
	}
	if res := e.upload(admin, "?accept_risk=1", []byte("not a zip")); res.Code != http.StatusBadRequest {
		t.Fatalf("bad package: %d", res.Code)
	}
	res := e.upload(admin, "?accept_risk=1", data)
	if res.Code != http.StatusOK {
		t.Fatalf("upload: %d %s", res.Code, res.Body)
	}
	var p store.Plugin
	if err := json.Unmarshal(res.Body.Bytes(), &p); err != nil || p.ID != id || p.Enabled {
		t.Fatalf("installed plugin = %+v (%v); a new plugin must not be sent anywhere", p, err)
	}

	path := "/api/plugins/" + id
	if res := e.do(admin, "PUT", path, `{"enabled":true,"agents":["a1"]}`); res.Code != http.StatusBadRequest {
		t.Fatalf("send without acknowledgement: %d", res.Code)
	}
	if res := e.do(viewer, "PUT", path, `{"enabled":true,"agents":["a1"],"accept_risk":true}`); res.Code != http.StatusForbidden {
		t.Fatalf("viewer send: %d", res.Code)
	}
	if res := e.do(admin, "PUT", path, `{"enabled":true,"agents":["a1"],"accept_risk":true}`); res.Code != http.StatusOK {
		t.Fatalf("send: %d %s", res.Code, res.Body)
	}
	// narrowing or changing config does not need it again
	if res := e.do(admin, "PUT", path, `{"config":{"a":1}}`); res.Code != http.StatusOK {
		t.Fatalf("config: %d %s", res.Code, res.Body)
	}
	if res := e.do(admin, "PUT", path, `{"all_agents":true}`); res.Code != http.StatusBadRequest {
		t.Fatalf("widening without acknowledgement: %d", res.Code)
	}

	res = e.do(viewer, "GET", "/api/plugins", "")
	var list []pluginView
	if err := json.Unmarshal(res.Body.Bytes(), &list); err != nil || len(list) != 1 || len(list[0].Targets) != 1 || list[0].Targets[0].State != "pending" {
		t.Fatalf("list: %s", res.Body)
	}

	// the page is served without a session, under a token only the list
	// gives out, and always inside the sandbox
	if list[0].PageURL == "" {
		t.Fatalf("no page url: %s", res.Body)
	}
	page := e.do("", "GET", list[0].PageURL, "")
	csp := page.Header().Get("Content-Security-Policy")
	if page.Code != http.StatusOK || !strings.HasPrefix(csp, "sandbox allow-scripts ") || strings.Contains(csp, "allow-same-origin") {
		t.Fatalf("plugin page: %d csp=%q", page.Code, csp)
	}
	dir := strings.TrimSuffix(list[0].PageURL, "page.html")
	if res := e.do("", "GET", dir+"run.sh", ""); res.Code != http.StatusOK || res.Header().Get("Content-Security-Policy") != csp {
		t.Fatalf("package file: %d", res.Code)
	}
	for _, bad := range []string{dir + "missing.js", "/api/public/plugin/" + id + "/page.html", "/api/public/plugin/0000/page.html"} {
		if res := e.do("", "GET", bad, ""); res.Code != http.StatusNotFound {
			t.Fatalf("%s: %d", bad, res.Code)
		}
	}
	// the console may only frame its own pages
	if csp := e.do(admin, "GET", "/api/plugins", "").Header().Get("Content-Security-Policy"); !strings.Contains(csp, "frame-src 'self'") {
		t.Fatalf("console csp = %q", csp)
	}
	if res := e.do("", "GET", "/api/public/plugin-ui.css", ""); res.Code != http.StatusOK || !strings.Contains(res.Body.String(), `[data-theme="dark"]`) {
		t.Fatalf("plugin stylesheet: %d", res.Code)
	}
	if res := e.do("", "GET", "/api/public/plugin-sdk.js", ""); res.Code != http.StatusOK || !strings.Contains(res.Body.String(), "acagent:api") {
		t.Fatalf("sdk: %d", res.Code)
	}
	if res := e.do(viewer, "GET", "/api/plugins/store", ""); res.Code != http.StatusForbidden {
		t.Fatalf("viewer store: %d", res.Code)
	}
	if res := e.do(admin, "DELETE", path, ""); res.Code != http.StatusNoContent {
		t.Fatalf("delete: %d", res.Code)
	}
}

// A page-only plugin is never sent to hosts.
func TestPageOnlyPluginStaysInThePanel(t *testing.T) {
	e := newEnv(t)
	admin := e.login("boss")
	ctx := context.Background()
	if err := e.store.CreateAgent(ctx, "a1", "edge", "", "hash"); err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, _ := zw.Create(plugin.ManifestName)
	_, _ = w.Write([]byte(`{"name":"report","version":"1","page":"ui/index.html"}`))
	w, _ = zw.Create("ui/index.html")
	_, _ = w.Write([]byte("<p>report</p>"))
	_ = zw.Close()
	data := buf.Bytes()
	path := "/api/plugins/" + plugin.ID(data)
	if res := e.upload(admin, "?accept_risk=1", data); res.Code != http.StatusOK {
		t.Fatalf("upload: %d %s", res.Code, res.Body)
	}
	if res := e.do(admin, "PUT", path, `{"accept_risk":true,"enabled":true,"all_agents":true}`); res.Code != http.StatusOK {
		t.Fatalf("update: %d %s", res.Code, res.Body)
	}
	p, err := e.store.GetPlugin(ctx, plugin.ID(data))
	if err != nil || !p.PanelOnly || p.Enabled || p.AllAgents || !strings.HasSuffix(e.plugins.PageURL(p.ID), "/ui/index.html") {
		t.Fatalf("plugin = %+v (%v); a page-only plugin has nothing to send", p, err)
	}
	if _, ok := e.plugins.PackageFor("a1", p.ID); ok {
		t.Fatal("a page-only plugin was offered to a host")
	}
}

func schemaPackage(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, body := range map[string]string{
		plugin.ManifestName: `{"name":"keys","version":"1","command":{"*":["sh","run.sh"]},"config_schema":{"fields":[
			{"key":"region","type":"select","options":[{"value":"eu"},{"value":"us"}]},
			{"key":"api_key","type":"secret","required":true}]}}`,
		"run.sh": "echo {}",
	} {
		w, _ := zw.Create(name)
		_, _ = w.Write([]byte(body))
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// Secret config fields reach agents and nobody else.
func TestPluginSecretsOnlyGoToAgents(t *testing.T) {
	e := newEnv(t)
	admin, viewer := e.login("boss"), e.login("guest")
	ctx := context.Background()
	if err := e.store.CreateAgent(ctx, "a1", "edge", "", "hash"); err != nil {
		t.Fatal(err)
	}
	data := schemaPackage(t)
	id := plugin.ID(data)
	if res := e.upload(admin, "?accept_risk=1", data); res.Code != http.StatusOK {
		t.Fatalf("upload: %d %s", res.Code, res.Body)
	}
	path := "/api/plugins/" + id
	if res := e.do(admin, "PUT", path, `{"config":{"region":"eu"}}`); res.Code != http.StatusBadRequest {
		t.Fatalf("missing required secret: %d", res.Code)
	}
	if res := e.do(admin, "PUT", path, `{"config":{"region":"mars","api_key":"k"}}`); res.Code != http.StatusBadRequest {
		t.Fatalf("bad option: %d", res.Code)
	}
	res := e.do(admin, "PUT", path, `{"enabled":true,"agents":["a1"],"accept_risk":true,"config":{"region":"eu","api_key":"sk-live"}}`)
	if res.Code != http.StatusOK || strings.Contains(res.Body.String(), "sk-live") {
		t.Fatalf("save: %d %s", res.Code, res.Body)
	}
	for _, who := range []string{admin, viewer} {
		res := e.do(who, "GET", "/api/plugins", "")
		if strings.Contains(res.Body.String(), "sk-live") || !strings.Contains(res.Body.String(), `\"api_key\":\"********@api_key\"`) ||
			!strings.Contains(res.Body.String(), `"config_schema":{"fields":[`) {
			t.Fatalf("list: %s", res.Body)
		}
	}
	// saving the mask back keeps the secret
	if res := e.do(admin, "PUT", path, `{"config":{"region":"us","api_key":"********@api_key"}}`); res.Code != http.StatusOK {
		t.Fatalf("resave: %d %s", res.Code, res.Body)
	}
	sync := &pb.TaskSync{}
	e.plugins.AddTasks("a1", sync)
	if len(sync.Plugins) != 1 || sync.Plugins[0].GetConfig() != `{"api_key":"sk-live","region":"us"}` {
		t.Fatalf("agent task = %v", sync.Plugins)
	}
	if p, _ := e.store.GetPlugin(ctx, id); p.Official {
		t.Fatal("unsigned upload is official")
	}
	if res := e.upload(admin, "?accept_risk=1&signature=AAAA", data); res.Code != http.StatusBadRequest {
		t.Fatalf("bad signature: %d", res.Code)
	}
}
