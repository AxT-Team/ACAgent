package store

import (
	"context"
	"testing"
	"time"
)

func TestMonitorLatencyBuckets(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	ctx := context.Background()
	step := 10 * time.Minute
	stepMs := step.Milliseconds()
	b0 := (time.Now().UnixMilli()/stepMs - 2) * stepMs
	for i := 1; i <= 3; i++ {
		if err := s.SaveMonitor(ctx, &Monitor{Name: "m", Type: "http", Executor: "server", IntervalS: 60}); err != nil {
			t.Fatal(err)
		}
	}

	results := []MonitorResult{
		{MonitorID: 1, TS: b0 + 1000, OK: true, LatencyMs: 10},
		{MonitorID: 1, TS: b0 + 2000, OK: true, LatencyMs: 30},
		{MonitorID: 1, TS: b0 + 3000, OK: false, LatencyMs: 5000}, // a timeout must not count as latency
		{MonitorID: 1, TS: b0 + stepMs + 1000, OK: false},
		{MonitorID: 2, TS: b0 + 1000, OK: true, LatencyMs: 7},
		{MonitorID: 3, TS: b0 + 1000, OK: true, LatencyMs: 99},  // not asked for
		{MonitorID: 1, TS: b0 - stepMs, OK: true, LatencyMs: 1}, // before the range
	}
	if err := s.InsertMonitorResults(ctx, results); err != nil {
		t.Fatal(err)
	}
	got, err := s.MonitorLatency(ctx, []int64{1, 2}, b0, step)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := got[3]; ok {
		t.Fatal("monitor 3 was not requested")
	}
	if len(got[1]) != 2 {
		t.Fatalf("monitor 1 buckets: %+v", got[1])
	}
	first := got[1][b0]
	if first.Checks != 3 || first.Failed != 1 || first.Avg != 20 || first.Min != 10 || first.Max != 30 {
		t.Fatalf("first bucket: %+v", first)
	}
	if second := got[1][b0+stepMs]; second.Checks != 1 || second.Failed != 1 || second.Avg != -1 {
		t.Fatalf("all-failed bucket should have no latency: %+v", second)
	}
	if b := got[2][b0]; b.Avg != 7 || b.Checks != 1 {
		t.Fatalf("monitor 2: %+v", b)
	}
	if empty, err := s.MonitorLatency(ctx, nil, b0, step); err != nil || len(empty) != 0 {
		t.Fatalf("no monitors: %v %v", empty, err)
	}
}
