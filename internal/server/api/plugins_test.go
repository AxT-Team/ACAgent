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

	page := e.do(admin, "GET", path+"/page", "")
	csp := page.Header().Get("Content-Security-Policy")
	if page.Code != http.StatusOK || !strings.HasPrefix(csp, "sandbox allow-scripts;") || strings.Contains(csp, "allow-same-origin") || !strings.Contains(csp, "default-src 'none'") {
		t.Fatalf("plugin page: %d csp=%q", page.Code, csp)
	}

	if res := e.do(viewer, "GET", "/api/plugins/store", ""); res.Code != http.StatusForbidden {
		t.Fatalf("viewer store: %d", res.Code)
	}
	if res := e.do(admin, "DELETE", path, ""); res.Code != http.StatusNoContent {
		t.Fatalf("delete: %d", res.Code)
	}
}
