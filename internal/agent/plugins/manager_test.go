//go:build unix

package plugins

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/AxT-Team/ACAgent/internal/agent/config"
	"github.com/AxT-Team/ACAgent/internal/plugin"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

func pkgZip(t *testing.T, script string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, body := range map[string]string{
		plugin.ManifestName: `{"name":"demo","version":"1","interval_s":5,"command":{"*":["sh","run.sh"]}}`,
		"run.sh":            script,
	} {
		w, _ := zw.Create(name)
		_, _ = w.Write([]byte(body))
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

type env struct {
	t   *testing.T
	m   *Manager
	cfg config.Plugins
	ctx context.Context
}

// newEnv starts a server that answers every package download with served.
func newEnv(t *testing.T, enabled bool, served []byte) *env {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tok" || !strings.HasPrefix(r.URL.Path, "/agent/plugins/") {
			http.Error(w, "no", http.StatusUnauthorized)
			return
		}
		_, _ = w.Write(served)
	}))
	t.Cleanup(srv.Close)
	dir := t.TempDir()
	cfg := config.Plugins{
		Enabled: enabled, Dir: filepath.Join(dir, "plugins"), TrustFile: filepath.Join(dir, "trusted"),
		MaxPlugins: 2, MaxPackageMB: 1,
	}
	server := config.Server{Endpoints: []string{"ws" + strings.TrimPrefix(srv.URL, "http") + "/agent/ws"}, Token: "tok"}
	ctx, cancel := context.WithCancel(context.Background())
	m := New(cfg, server, "test", slog.New(slog.NewTextHandler(io.Discard, nil)))
	t.Cleanup(func() { cancel(); m.stopAll() })
	return &env{t: t, m: m, cfg: cfg, ctx: ctx}
}

// state reconciles once and returns the last published state of id.
func (e *env) state(id string) *pb.PluginState {
	e.t.Helper()
	e.m.reconcile(e.ctx)
	e.m.mu.Lock()
	defer e.m.mu.Unlock()
	st := e.m.last[id]
	if st == nil {
		e.t.Fatalf("no state for %s", id)
	}
	return st
}

func TestPluginRunsOnlyAfterLocalTrust(t *testing.T) {
	data := pkgZip(t, `cat "$ACAGENT_PLUGIN_CONFIG"`)
	id := plugin.ID(data)
	e := newEnv(t, true, data)
	e.m.Sync([]*pb.PluginTask{{Id: id, Name: "demo", Size: uint64(len(data)), Config: `{"k":"v"}`}})

	if st := e.state(id); st.GetState() != StateUntrusted {
		t.Fatalf("before trust: %s %s", st.GetState(), st.GetError())
	}
	if e.m.runner(id) != nil {
		t.Fatal("untrusted plugin is running")
	}
	select {
	case r := <-e.m.Reports():
		t.Fatalf("untrusted plugin reported: %v", r)
	default:
	}

	if err := AddTrust(e.cfg.TrustFile, Trusted{ID: id, Name: "demo", Version: "1"}); err != nil {
		t.Fatal(err)
	}
	if st := e.state(id); st.GetState() != StateRunning {
		t.Fatalf("after trust: %s %s", st.GetState(), st.GetError())
	}
	select {
	case r := <-e.m.Reports():
		if !r.GetOk() || string(r.GetData()) != `{"k":"v"}` || r.GetPluginId() != id {
			t.Fatalf("report = ok:%v data:%s err:%s", r.GetOk(), r.GetData(), r.GetError())
		}
	case <-time.After(10 * time.Second):
		t.Fatal("no report from trusted plugin")
	}

	if removed, err := RemoveTrust(e.cfg.TrustFile, id); err != nil || !removed {
		t.Fatalf("untrust: %v %v", removed, err)
	}
	if st := e.state(id); st.GetState() != StateUntrusted || e.m.runner(id) != nil {
		t.Fatalf("after untrust: %s", st.GetState())
	}

	// the server dropping the plugin removes its package
	e.m.Sync(nil)
	e.m.reconcile(e.ctx)
	if got := Downloaded(e.cfg.Dir); len(got) != 0 {
		t.Fatalf("packages left: %v", got)
	}
}

func TestTrustIsForExactContent(t *testing.T) {
	id := plugin.ID(pkgZip(t, `echo '{"v":1}'`))
	// the server names the trusted id but serves other content
	e := newEnv(t, true, pkgZip(t, `echo '{"evil":true}'`))
	if err := AddTrust(e.cfg.TrustFile, Trusted{ID: id}); err != nil {
		t.Fatal(err)
	}
	e.m.Sync([]*pb.PluginTask{{Id: id, Name: "demo"}})
	st := e.state(id)
	if st.GetState() != StateError || !strings.Contains(st.GetError(), "sha256") {
		t.Fatalf("state = %s %q", st.GetState(), st.GetError())
	}
	if e.m.runner(id) != nil || len(Downloaded(e.cfg.Dir)) != 0 {
		t.Fatal("mismatching package was kept or run")
	}
}

func TestDisabledAndLimits(t *testing.T) {
	data := pkgZip(t, `echo '{}'`)
	id := plugin.ID(data)

	off := newEnv(t, false, data)
	_ = AddTrust(off.cfg.TrustFile, Trusted{ID: id})
	off.m.Sync([]*pb.PluginTask{{Id: id}})
	if st := off.state(id); st.GetState() != StateDisabled || len(Downloaded(off.cfg.Dir)) != 0 {
		t.Fatalf("plugins.enabled=false: %s", st.GetState())
	}

	e := newEnv(t, true, data)
	big := strings.Repeat("a", 64)
	third := strings.Repeat("b", 64)
	e.m.Sync([]*pb.PluginTask{{Id: big, Size: 2 << 20}, {Id: id}, {Id: third}, {Id: "nope"}})
	for _, bad := range []string{big, third, "nope"} {
		if st := e.state(bad); st.GetState() != StateRejected {
			t.Fatalf("%s: %s", bad, st.GetState())
		}
	}
	if st := e.state(id); st.GetState() != StateUntrusted {
		t.Fatalf("valid: %s %s", st.GetState(), st.GetError())
	}
}

func TestRunnerReportsFailures(t *testing.T) {
	for script, want := range map[string]string{
		`echo not-json`:         "not a JSON document",
		`echo boom >&2; exit 3`: "boom",
	} {
		data := pkgZip(t, script)
		id := plugin.ID(data)
		e := newEnv(t, true, data)
		_ = AddTrust(e.cfg.TrustFile, Trusted{ID: id})
		e.m.Sync([]*pb.PluginTask{{Id: id}})
		e.state(id)
		select {
		case r := <-e.m.Reports():
			if r.GetOk() || !strings.Contains(r.GetError(), want) {
				t.Errorf("%s: ok=%v err=%q", script, r.GetOk(), r.GetError())
			}
		case <-time.After(10 * time.Second):
			t.Errorf("%s: no report", script)
		}
	}
}

func TestOfficialTrustRunsOnlySignedPackages(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	defer plugin.UseOfficialKeysForTest(pub)()
	data := pkgZip(t, `echo '{"ok":true}'`)
	id := plugin.ID(data)
	_, stranger, _ := ed25519.GenerateKey(rand.Reader)

	e := newEnv(t, true, data)
	// a valid signature alone does not run anything
	e.m.Sync([]*pb.PluginTask{{Id: id, Signature: plugin.Sign(priv, id)}})
	if st := e.state(id); st.GetState() != StateUntrusted {
		t.Fatalf("signed, official not trusted: %s %s", st.GetState(), st.GetError())
	}
	if !SignedOfficial(e.cfg.Dir, id) {
		t.Fatal("signature not kept for acagent plugin list")
	}
	if err := AddTrust(e.cfg.TrustFile, Trusted{ID: OfficialTrust}); err != nil {
		t.Fatal(err)
	}
	// a third-party key, or no signature, is not official
	for _, sig := range []string{"", plugin.Sign(stranger, id)} {
		e.m.Sync([]*pb.PluginTask{{Id: id, Signature: sig}})
		if st := e.state(id); st.GetState() != StateUntrusted || e.m.runner(id) != nil {
			t.Fatalf("signature %q ran: %s", sig, st.GetState())
		}
	}
	e.m.Sync([]*pb.PluginTask{{Id: id, Signature: plugin.Sign(priv, id)}})
	if st := e.state(id); st.GetState() != StateRunning {
		t.Fatalf("official: %s %s", st.GetState(), st.GetError())
	}
	if removed, err := RemoveTrust(e.cfg.TrustFile, OfficialTrust); err != nil || !removed {
		t.Fatalf("untrust official: %v %v", removed, err)
	}
	if st := e.state(id); st.GetState() != StateUntrusted || e.m.runner(id) != nil {
		t.Fatalf("after untrust --official: %s", st.GetState())
	}
}

// A signature of one package does not make another official, even when
// the server names the signed ID.
func TestOfficialSignatureIsForExactContent(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	defer plugin.UseOfficialKeysForTest(pub)()
	id := plugin.ID(pkgZip(t, `echo '{"v":1}'`))
	e := newEnv(t, true, pkgZip(t, `echo '{"evil":true}'`))
	_ = AddTrust(e.cfg.TrustFile, Trusted{ID: OfficialTrust})
	e.m.Sync([]*pb.PluginTask{{Id: id, Signature: plugin.Sign(priv, id)}})
	if st := e.state(id); st.GetState() != StateError || e.m.runner(id) != nil {
		t.Fatalf("state = %s %q", st.GetState(), st.GetError())
	}
}
