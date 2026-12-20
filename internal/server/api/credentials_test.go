package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestCreateAgentReturnsInstallCommands(t *testing.T) {
	e := newEnv(t)
	boss := e.login("boss")
	res := e.do(boss, "POST", "/api/agents", `{"name":"edge"}`)
	if res.Code != http.StatusOK && res.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", res.Code, res.Body)
	}
	var c agentCredentials
	if err := json.Unmarshal(res.Body.Bytes(), &c); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(c.Install, "/install.sh | sudo sh") || !strings.Contains(c.Install, c.Token) {
		t.Fatalf("linux install: %q", c.Install)
	}
	if !strings.Contains(c.InstallWindows, "/install.ps1") || !strings.Contains(c.InstallWindows, "-Token '"+c.Token+"'") ||
		!strings.Contains(c.InstallWindows, "-Endpoint 'ws") {
		t.Fatalf("windows install: %q", c.InstallWindows)
	}
	if !strings.HasPrefix(c.Endpoint, "ws") || !strings.HasSuffix(c.Endpoint, "/agent/ws") ||
		!strings.HasPrefix(c.Install, "curl -fsSL "+c.Base+"/install.sh") {
		t.Fatalf("base %q endpoint %q", c.Base, c.Endpoint)
	}
}

func TestServesInstallScripts(t *testing.T) {
	e := newEnv(t)
	for path, want := range map[string]string{"/install.sh": "#!/bin/sh", "/install.ps1": "-Uninstall"} {
		res := e.do("", "GET", path, "")
		if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), want) ||
			!strings.HasPrefix(res.Header().Get("Content-Type"), "text/plain") {
			t.Fatalf("%s: %d %q", path, res.Code, res.Header().Get("Content-Type"))
		}
	}
}
