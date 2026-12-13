package api

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/AxT-Team/ACAgent/internal/server/store"
)

func TestAgentRegion(t *testing.T) {
	e := newEnv(t)
	boss := e.login("boss")
	ctx := context.Background()
	if err := e.store.CreateAgent(ctx, "h1", "host", "", "hash"); err != nil {
		t.Fatal(err)
	}
	if err := e.store.UpdateAgentConnection(ctx, "h1", store.HostInfo{}, "v", "", "8.8.8.8"); err != nil {
		t.Fatal(err)
	}
	get := func() (region, country string) {
		res := e.do(boss, "GET", "/api/agents/h1", "")
		var v struct{ Region, Country string }
		if err := json.Unmarshal(res.Body.Bytes(), &v); err != nil {
			t.Fatal(err)
		}
		return v.Region, v.Country
	}
	if r, c := get(); r != "" || c != "US" {
		t.Fatalf("region %q country %q, want detected US", r, c)
	}
	for _, bad := range []string{`"jp"`, `"JPN"`, `"J"`, `"<b>"`} {
		if res := e.do(boss, "PATCH", "/api/agents/h1", `{"region":`+bad+`}`); res.Code != http.StatusBadRequest {
			t.Errorf("region %s: %d, want 400", bad, res.Code)
		}
	}
	if res := e.do(boss, "PATCH", "/api/agents/h1", `{"region":"JP"}`); res.Code != http.StatusOK {
		t.Fatalf("set region: %d %s", res.Code, res.Body)
	}
	if r, c := get(); r != "JP" || c != "US" {
		t.Fatalf("region %q country %q", r, c)
	}
	if res := e.do(boss, "PATCH", "/api/agents/h1", `{"name":"renamed"}`); res.Code != http.StatusOK {
		t.Fatal(res.Code)
	}
	if r, _ := get(); r != "JP" {
		t.Fatalf("patch without region cleared it: %q", r)
	}
	if res := e.do(boss, "PATCH", "/api/agents/h1", `{"region":""}`); res.Code != http.StatusOK {
		t.Fatal(res.Code)
	}
	if r, _ := get(); r != "" {
		t.Fatalf("region not cleared: %q", r)
	}
}
