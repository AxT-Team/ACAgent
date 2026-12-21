package procmon

import (
	"context"
	"errors"
	"log/slog"
	"testing"
	"time"

	"github.com/AxT-Team/ACAgent/internal/server/store"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

func TestMatchRule(t *testing.T) {
	nginx := &Group{Name: "nginx", Exe: "/usr/sbin/nginx", User: "www-data"}
	win := &Group{Name: "svchost.exe", Exe: `C:\Windows\System32\svchost.exe`, User: "SYSTEM"}
	anon := &Group{Name: "kworker", User: "root"}
	cases := []struct {
		rule store.ProcessRule
		g    *Group
		want bool
	}{
		{store.ProcessRule{Pattern: "/usr/sbin/nginx"}, nginx, true},
		{store.ProcessRule{Pattern: "/usr/sbin/*"}, nginx, true},
		{store.ProcessRule{Pattern: "/usr/*"}, nginx, false},
		{store.ProcessRule{Pattern: "/usr/**"}, nginx, true},
		{store.ProcessRule{Pattern: "nginx"}, nginx, true},
		{store.ProcessRule{Pattern: "ngin?"}, nginx, true},
		{store.ProcessRule{Pattern: "/usr/sbin/nginx", User: "root"}, nginx, false},
		{store.ProcessRule{Pattern: "/usr/sbin/nginx", AgentID: "other"}, nginx, false},
		{store.ProcessRule{Pattern: `c:\windows\system32\*.exe`}, win, true},
		{store.ProcessRule{Pattern: "svchost.exe"}, win, true},
		{store.ProcessRule{Pattern: "kworker"}, anon, true},
		{store.ProcessRule{Pattern: "/usr/**"}, anon, false},
		{*ruleFor(&Group{Name: "a", Exe: "/opt/[x]/a*"}, "h1", "snapshot"), &Group{Name: "a", Exe: "/opt/[x]/a*"}, true},
		{*ruleFor(&Group{Name: "a", Exe: "/opt/[x]/a*"}, "h1", "snapshot"), &Group{Name: "a", Exe: "/opt/x/abc"}, false},
	}
	for i, c := range cases {
		if got := matchRule(&c.rule, "h1", c.g); got != c.want {
			t.Errorf("case %d: matchRule(%q, %q) = %v, want %v", i, c.rule.Pattern, c.g.Exe, got, c.want)
		}
	}
}

func TestInTempDir(t *testing.T) {
	dirs := DefaultConfig().TempDirs
	for exe, want := range map[string]bool{
		"/tmp/x":                                true,
		"/dev/shm/.a/b":                         true,
		"/usr/bin/tmp":                          false,
		"/tmpfoo/x":                             false,
		`C:\Windows\Temp\a.exe`:                 true,
		`C:\Users\Bob\AppData\Local\Temp\x.exe`: true,
		"":                                      false,
	} {
		if got := inTempDir(exe, dirs); got != want {
			t.Errorf("inTempDir(%q) = %v, want %v", exe, got, want)
		}
	}
}

func snapshot(groups ...*pb.ProcessGroup) *pb.ProcessSnapshot {
	return &pb.ProcessSnapshot{TsUnixMs: time.Now().UnixMilli(), Total: uint32(len(groups)), Groups: groups}
}

func TestLifecycle(t *testing.T) {
	ctx := context.Background()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err := st.CreateAgent(ctx, "h1", "web-1", "", "hash"); err != nil {
		t.Fatal(err)
	}
	svc := New(st, slog.Default())
	if err := svc.Start(ctx); err != nil {
		t.Fatal(err)
	}

	sshd := &pb.ProcessGroup{Name: "sshd", Exe: "/usr/sbin/sshd", User: "root", Count: 1, CpuPercent: 1}
	stale := &pb.ProcessGroup{Name: "x", Exe: "/usr/bin/x", User: "root", ExeDeleted: true}
	svc.Record(ctx, "h1", 1<<30, snapshot(sshd, stale))
	if h := svc.Summary("h1"); h.BaselineAt == 0 || h.Rules != 1 {
		t.Fatalf("first report should create a baseline without the deleted binary: %+v", h)
	}
	if h := svc.Summary("h1"); h.Suspicious != 1 {
		t.Fatalf("deleted executable must be flagged even on the first report: %+v", h)
	}

	miner := &pb.ProcessGroup{Name: "kdevtmpfsi", Exe: "/tmp/kdevtmpfsi", User: "www-data", CpuPercent: 350, Pid: 4242}
	for range 3 {
		svc.Record(ctx, "h1", 1<<30, snapshot(sshd, stale, miner))
	}
	kinds := map[string]bool{}
	for _, e := range svc.OpenEvents("h1") {
		if e.Name == "kdevtmpfsi" {
			kinds[e.Kind] = true
		}
	}
	if kinds[KindNew] || !kinds[KindTemp] || !kinds[KindCPU] {
		t.Fatalf("expected one suspicious event (temp_exec) and high_cpu, got %v", kinds)
	}
	if n := len(svc.OpenEvents("h1")); n != 3 {
		t.Fatalf("repeated reports must not duplicate events, got %d open", n)
	}
	snap, _ := svc.Snapshot("h1")
	for _, g := range snap.Groups {
		if g.Name == "kdevtmpfsi" && len(g.Flags) != 3 {
			t.Fatalf("all reasons should still be shown: %v", g.Flags)
		}
	}

	// the process exits: usage ends on its own, suspicious events wait
	svc.Record(ctx, "h1", 1<<30, snapshot(sshd, stale))
	for _, e := range svc.OpenEvents("h1") {
		if e.Kind == KindCPU {
			t.Fatal("usage event should close when the process is gone")
		}
		if e.Name == "kdevtmpfsi" && e.Active {
			t.Fatal("event should be inactive after the process exits")
		}
	}
	if h := svc.Summary("h1"); h.Suspicious != 2 {
		t.Fatalf("suspicious events stay open until handled: %+v", h)
	}

	var minerID int64
	for _, e := range svc.OpenEvents("h1") {
		if e.Kind == KindTemp {
			minerID = e.ID
		}
	}
	if err := svc.AllowEvent(ctx, minerID, false); err != nil {
		t.Fatal(err)
	}
	if h := svc.Summary("h1"); h.Suspicious != 1 {
		t.Fatalf("whitelisting should handle every event of that program: %+v", h)
	}
	if err := svc.Handle(ctx, "h1", nil); err != nil {
		t.Fatal(err)
	}
	if h := svc.Summary("h1"); h.Suspicious != 0 {
		t.Fatalf("handle all: %+v", h)
	}

	// state survives a restart
	again := New(st, slog.Default())
	if err := again.Start(ctx); err != nil {
		t.Fatal(err)
	}
	if h := again.Summary("h1"); h.Rules != 2 || h.BaselineAt == 0 {
		t.Fatalf("restart: %+v", h)
	}
	snap, _ = svc.Snapshot("h1")
	for _, g := range snap.Groups {
		if g.Name == "sshd" && (!g.Allowed || len(g.Flags) != 0) {
			t.Fatalf("baseline program flagged: %+v", g)
		}
	}
}

func TestDisabledHostIgnored(t *testing.T) {
	ctx := context.Background()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	_ = st.CreateAgent(ctx, "h1", "a", "", "x")
	_ = st.CreateAgent(ctx, "h2", "b", "", "y")
	svc := New(st, slog.Default())
	if err := svc.Start(ctx); err != nil {
		t.Fatal(err)
	}
	cfg := svc.Config()
	cfg.Agents = []string{"h1"}
	if err := svc.SetConfig(ctx, cfg); err != nil {
		t.Fatal(err)
	}
	sync := &pb.TaskSync{}
	svc.AddTasks("h2", sync)
	if sync.ProcessWatch != nil {
		t.Fatal("uncovered host must not be asked for processes")
	}
	svc.Record(ctx, "h2", 0, snapshot(&pb.ProcessGroup{Name: "x", Exe: "/tmp/x"}))
	if _, ok := svc.Snapshot("h2"); ok {
		t.Fatal("reports from uncovered hosts must be ignored")
	}
}

func TestUnnamedProcess(t *testing.T) {
	ctx := context.Background()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err := st.CreateAgent(ctx, "h1", "web-1", "", "hash"); err != nil {
		t.Fatal(err)
	}
	svc := New(st, slog.Default())
	if err := svc.Start(ctx); err != nil {
		t.Fatal(err)
	}
	sshd := &pb.ProcessGroup{Name: "sshd", Exe: "/usr/sbin/sshd", User: "root"}
	anon := &pb.ProcessGroup{User: "root", Pid: 1544795}
	svc.Record(ctx, "h1", 1<<30, snapshot(sshd, anon))
	if h := svc.Summary("h1"); h.Rules != 1 {
		t.Fatalf("baseline must skip unnamed processes: %+v", h)
	}
	hot := &pb.ProcessGroup{User: "root", Pid: 1544796, CpuPercent: 400}
	for range 3 {
		svc.Record(ctx, "h1", 1<<30, snapshot(sshd, hot))
	}
	events := svc.OpenEvents("h1")
	if len(events) != 1 || events[0].Kind != KindCPU {
		t.Fatalf("unnamed process must not be flagged as new, got %+v", events)
	}
	if err := svc.AllowEvent(ctx, events[0].ID, false); !errors.Is(err, ErrUnidentified) {
		t.Fatalf("whitelisting an unnamed process: %v", err)
	}
	if h := svc.Summary("h1"); h.Rules != 1 {
		t.Fatalf("no rule may be added: %+v", h)
	}
}
