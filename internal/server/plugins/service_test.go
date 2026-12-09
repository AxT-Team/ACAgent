package plugins

import (
	"archive/zip"
	"bytes"
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/AxT-Team/ACAgent/internal/plugin"
	"github.com/AxT-Team/ACAgent/internal/server/store"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

func pkgZip(t *testing.T, version string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, _ := zw.Create(plugin.ManifestName)
	_, _ = w.Write([]byte(`{"name":"demo","version":"` + version + `","command":{"*":["true"]}}`))
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func newService(t *testing.T) (*Service, *store.Store) {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	ctx := context.Background()
	for _, id := range []string{"a1", "a2"} {
		if err := st.CreateAgent(ctx, id, id, "", "hash-"+id); err != nil {
			t.Fatal(err)
		}
	}
	s := New(st, t.TempDir(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err := s.Start(ctx); err != nil {
		t.Fatal(err)
	}
	return s, st
}

func TestOnlyTargetedHostsGetThePlugin(t *testing.T) {
	s, st := newService(t)
	ctx := context.Background()
	p, err := s.Install(ctx, pkgZip(t, "1"), SourceUpload, "")
	if err != nil {
		t.Fatal(err)
	}
	tasks := func(agent string) int {
		sync := &pb.TaskSync{}
		s.AddTasks(agent, sync)
		return len(sync.GetPlugins())
	}
	if _, ok := s.PackageFor("a1", p.ID); ok || tasks("a1") != 0 {
		t.Fatal("a freshly installed plugin is sent to a host")
	}

	p.Enabled, p.Agents = true, []string{"a1"}
	if err := st.UpdatePluginTargets(ctx, p); err != nil {
		t.Fatal(err)
	}
	if err := s.Reload(ctx); err != nil {
		t.Fatal(err)
	}
	if _, ok := s.PackageFor("a1", p.ID); !ok || tasks("a1") != 1 {
		t.Fatal("targeted host does not get the plugin")
	}
	if _, ok := s.PackageFor("a2", p.ID); ok || tasks("a2") != 0 {
		t.Fatal("other host gets the plugin")
	}

	// reports and states from a host the plugin is not sent to are dropped
	for _, agent := range []string{"a1", "a2"} {
		s.RecordStatus(ctx, agent, &pb.PluginStatus{Plugins: []*pb.PluginState{{Id: p.ID, State: "running"}, {Id: p.ID, State: "bogus"}}})
		s.RecordReport(ctx, agent, &pb.PluginReport{PluginId: p.ID, Ok: true, Data: []byte(`{"n":1}`)})
	}
	s.RecordReport(ctx, "a1", &pb.PluginReport{PluginId: p.ID, Ok: true, Data: []byte(`not json`)})
	states, _ := st.ListPluginStates(ctx)
	if len(states) != 1 || states[0].AgentID != "a1" || states[0].State != "running" {
		t.Fatalf("states = %+v", states)
	}
	latest, _ := st.LatestPluginReports(ctx, p.ID)
	if len(latest) != 1 || latest[0].AgentID != "a1" || latest[0].OK {
		t.Fatalf("latest = %+v", latest)
	}
	all, _ := st.PluginReports(ctx, p.ID, "a1", 10)
	if len(all) != 2 || string(all[1].Data) != `{"n":1}` {
		t.Fatalf("reports = %+v", all)
	}

	// a new version replaces the old one, keeps its targets and has a new
	// id, so hosts must trust it again
	p2, err := s.Install(ctx, pkgZip(t, "2"), SourceUpload, "")
	if err != nil {
		t.Fatal(err)
	}
	if p2.ID == p.ID || !p2.Enabled || len(p2.Agents) != 1 {
		t.Fatalf("upgrade = %+v", p2)
	}
	if _, ok := s.PackageFor("a1", p.ID); ok {
		t.Fatal("old version still served")
	}
	if states, _ := st.ListPluginStates(ctx); len(states) != 0 {
		t.Fatalf("states kept across versions: %+v", states)
	}
}

func TestInstallFromIndexChecksHash(t *testing.T) {
	s, _ := newService(t)
	ctx := context.Background()
	good := pkgZip(t, "1")
	mux := http.NewServeMux()
	mux.HandleFunc("/index.json", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"plugins":[
			{"name":"demo","version":"1","url":"good.zip","sha256":"` + plugin.ID(good) + `"},
			{"name":"swapped","version":"1","url":"good.zip","sha256":"` + plugin.ID([]byte("other")) + `"},
			{"name":"bad","url":"javascript:1","sha256":"x"}]}`))
	})
	mux.HandleFunc("/good.zip", func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write(good) })
	srv := httptest.NewServer(mux)
	defer srv.Close()

	if err := s.SetIndexURL(ctx, "ftp://x"); err == nil {
		t.Fatal("non-http index accepted")
	}
	if err := s.SetIndexURL(ctx, srv.URL+"/index.json"); err != nil {
		t.Fatal(err)
	}
	entries, err := s.Index(ctx)
	if err != nil || len(entries) != 2 || entries[0].URL != srv.URL+"/good.zip" {
		t.Fatalf("index = %+v %v", entries, err)
	}
	if _, err := s.InstallFromIndex(ctx, plugin.ID([]byte("other"))); err == nil {
		t.Fatal("package not matching the index hash was installed")
	}
	if p, err := s.InstallFromIndex(ctx, plugin.ID(good)); err != nil || p.Name != "demo" {
		t.Fatalf("install: %+v %v", p, err)
	}
}
