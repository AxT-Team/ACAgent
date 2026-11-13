package files

import (
	"context"
	"log/slog"
	"testing"
	"time"

	"github.com/AxT-Team/ACAgent/internal/server/store"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

func TestService(t *testing.T) {
	ctx := context.Background()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	_ = st.CreateAgent(ctx, "h1", "web-1", "", "a")
	_ = st.CreateAgent(ctx, "h2", "web-2", "", "b")

	limit := func(v uint64) *uint64 { return &v }
	w := &store.FileWatch{
		Name: "logs", Path: "/var/log", Patterns: []string{" *.log ", "*.log"}, Agents: []string{"h1"}, Enabled: true,
		Limits: store.FileLimits{TotalBytes: limit(1000), LargestBytes: limit(500), GrowthBytes: limit(100)},
	}
	if err := Validate(w); err != nil {
		t.Fatal(err)
	}
	if w.IntervalS != 300 || len(w.Patterns) != 1 {
		t.Fatalf("defaults and pattern cleanup: %+v", w)
	}
	if err := st.SaveFileWatch(ctx, w); err != nil {
		t.Fatal(err)
	}
	svc := New(st, slog.Default())
	if err := svc.Start(ctx); err != nil {
		t.Fatal(err)
	}

	sync := &pb.TaskSync{}
	svc.AddTasks("h2", sync)
	if len(sync.FileTasks) != 0 {
		t.Fatal("watch limited to h1 must not reach h2")
	}
	svc.AddTasks("h1", sync)
	if len(sync.FileTasks) != 1 || sync.FileTasks[0].GetTopN() != TopN {
		t.Fatalf("tasks for h1: %+v", sync.FileTasks)
	}

	id := sync.FileTasks[0].GetId()
	start := time.Now().Add(-40 * time.Minute)
	svc.Record(ctx, "h2", []*pb.FileReport{{TaskId: id, Ok: true, TotalBytes: 9999, TsUnixMs: start.UnixMilli()}})
	if svc.Status(w.ID, "h2").State != StatePending {
		t.Fatal("reports from hosts outside the watch must be ignored")
	}

	svc.Record(ctx, "h1", []*pb.FileReport{{TaskId: id, Ok: true, TotalBytes: 400, FileCount: 2, TsUnixMs: start.UnixMilli()}})
	if s := svc.Status(w.ID, "h1"); s.State != StateOK || s.Growth != nil {
		t.Fatalf("first report: %+v", s)
	}
	svc.Record(ctx, "h1", []*pb.FileReport{{
		TaskId: id, Ok: true, TotalBytes: 900, FileCount: 3, TsUnixMs: time.Now().UnixMilli(),
		TopFiles: []*pb.FileEntry{{Path: "big\n.log", Size: 600}},
	}})
	s := svc.Status(w.ID, "h1")
	if s.State != StateBreach || len(s.Breaches) != 2 || s.Growth == nil || *s.Growth < 700 {
		t.Fatalf("expected largest-file and growth breaches: %+v growth=%v", s, s.Growth)
	}
	if s.Top[0].Path != "big?.log" {
		t.Fatalf("agent supplied names must be sanitized: %q", s.Top[0].Path)
	}

	svc.Record(ctx, "h1", []*pb.FileReport{{TaskId: id, Error: "permission_denied", TsUnixMs: time.Now().UnixMilli()}})
	if s := svc.Status(w.ID, "h1"); s.State != StateError || len(s.Breaches) != 0 {
		t.Fatalf("error report: %+v", s)
	}

	core := &store.FileWatch{Name: "core", Path: "/var/lib/systemd/coredump", Enabled: true, Limits: store.FileLimits{FileCount: limit(0)}}
	if err := Validate(core); err != nil {
		t.Fatal(err)
	}
	if got := breaches(core.Limits, store.FileResult{OK: true, FileCount: 1}, nil, nil); len(got) != 1 {
		t.Fatalf("a zero limit means any file: %v", got)
	}
	if got := breaches(core.Limits, store.FileResult{OK: true}, nil, nil); len(got) != 0 {
		t.Fatalf("no files, no breach: %v", got)
	}

	restarted := New(st, slog.Default())
	if err := restarted.Start(ctx); err != nil {
		t.Fatal(err)
	}
	if s := restarted.Status(w.ID, "h1"); s.State != StateError || s.Last == nil {
		t.Fatalf("state after restart: %+v", s)
	}
}

func TestValidateRejects(t *testing.T) {
	for _, w := range []*store.FileWatch{
		{Name: "", Path: "/var/log"},
		{Name: "x", Path: "relative"},
		{Name: "x", Path: "/var/log/../../etc"},
		{Name: "x", Path: "/var/log", IntervalS: 10},
		{Name: "x", Path: "/var/log", Patterns: []string{"../x"}},
	} {
		if err := Validate(w); err == nil {
			t.Errorf("expected error for %+v", w)
		}
	}
}
