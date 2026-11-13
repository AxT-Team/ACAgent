package procwatch

import (
	"context"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/AxT-Team/ACAgent/internal/agent/config"
)

func TestRedact(t *testing.T) {
	cases := map[string][]string{
		"mysql --user=root --password=***":      {"mysql", "--user=root", "--password=hunter2"},
		"app --token *** --port 80":             {"app", "--token", "abc", "--port", "80"},
		"env DB_PASSWORD=*** run":               {"env", "DB_PASSWORD=x", "run"},
		"curl https://bob:***@example.com/x":    {"curl", "https://bob:pw@example.com/x"},
		"app --api-key=*** --verbose":           {"app", "--api-key=k", "--verbose"},
		"app --auth --verbose":                  {"app", "--auth", "--verbose"},
		"nginx -g daemon off;":                  {"nginx", "-g", "daemon off;"},
		"app --dbPassword=***":                  {"app", "--dbPassword=x"},
		"app --access_key=*** --session-id=***": {"app", "--access_key=a", "--session-id=b"},
		"qq --bypasscsp-schemes=app --passive":  {"qq", "--bypasscsp-schemes=app", "--passive"},
		"app --compass=north --keyfile=/k.pem":  {"app", "--compass=north", "--keyfile=/k.pem"},
		"mysqladmin --mysql-pwd=***":            {"mysqladmin", "--mysql-pwd=x"},
		"svc --client-secret ***":               {"svc", "--client-secret", "s"},
		"svc --github-token=***":                {"svc", "--github-token=t"},
	}
	for want, args := range cases {
		if got := Redact(args); got != want {
			t.Errorf("Redact(%q) = %q, want %q", args, got, want)
		}
	}
}

func TestClean(t *testing.T) {
	if got := clean("a\nb\xffc", 64); strings.ContainsAny(got, "\n") || !strings.Contains(got, "\uFFFD") {
		t.Errorf("clean: %q", got)
	}
	if got := clean(strings.Repeat("进", 100), 10); len(got) > 10+len("…") {
		t.Errorf("not truncated: %q", got)
	}
}

func TestGroup(t *testing.T) {
	now := time.Now()
	snap := group([]proc{
		{pid: 10, ppid: 1, name: "nginx", exe: "/usr/sbin/nginx", user: "root", cpu: 1, rss: 10, created: 100},
		{pid: 11, ppid: 10, name: "nginx", exe: "/usr/sbin/nginx", user: "www-data", cpu: 30, rss: 20, created: 200},
		{pid: 12, ppid: 10, name: "nginx", exe: "/usr/sbin/nginx", user: "www-data", cpu: 30, rss: 20, created: 300},
		{pid: 20, ppid: 1, name: "x", exe: "/tmp/x", deleted: true, user: "nobody", cpu: 90, rss: 5, created: 50},
	}, map[int32]string{1: "systemd", 10: "nginx"}, now)

	if snap.GetTotal() != 4 || len(snap.GetGroups()) != 3 {
		t.Fatalf("unexpected snapshot %+v", snap)
	}
	top := snap.GetGroups()[0]
	if top.GetExe() != "/tmp/x" || !top.GetExeDeleted() {
		t.Errorf("groups must be sorted by cpu: %+v", top)
	}
	workers := snap.GetGroups()[1]
	if workers.GetCount() != 2 || workers.GetPid() != 12 || workers.GetParent() != "nginx" || workers.GetCpuPercent() != 60 {
		t.Errorf("worker group: %+v", workers)
	}
}

func TestSnapshotLive(t *testing.T) {
	w := New(config.DeepProcesses{Enabled: true, MinInterval: 30 * time.Second}, slog.Default())
	if w.snapshot(context.Background()) == nil {
		t.Skip("process listing unavailable")
	}
	snap := w.snapshot(context.Background())
	if snap.GetTotal() == 0 || len(snap.GetGroups()) == 0 {
		t.Fatalf("expected processes, got %+v", snap)
	}
	for _, g := range snap.GetGroups() {
		if g.GetCmdline() != "" {
			t.Fatal("command lines must not be reported unless include_cmdline is set")
		}
	}
}
