package store

import (
	"context"
	"testing"
	"time"
)

func minuteRow(t *testing.T, s *Store, agentID string, ts int64) (cpu float64, ok bool) {
	t.Helper()
	err := s.db.QueryRow(`SELECT cpu FROM metrics_1m WHERE agent_id = ? AND ts = ?`, agentID, ts).Scan(&cpu)
	return cpu, err == nil
}

func TestRollupKeepsReplayedSamples(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	now := time.Now().Truncate(time.Minute)
	recent := now.Add(-2 * time.Minute).UnixMilli()
	offline := now.Add(-30 * time.Minute).UnixMilli()

	// one agent keeps reporting while the other is offline
	if err := s.InsertMetrics(ctx, "online", []MetricPoint{{TS: recent + 1000, CPU: 50}}); err != nil {
		t.Fatal(err)
	}
	if err := s.RollupMinutes(ctx); err != nil {
		t.Fatal(err)
	}
	if cpu, ok := minuteRow(t, s, "online", recent); !ok || cpu != 50 {
		t.Fatalf("regular rollup: %v %v", cpu, ok)
	}

	// the offline agent reconnects and replays its buffer, which lies
	// behind what the rollup has already covered
	replay := []MetricPoint{
		{TS: offline + 1000, CPU: 10}, {TS: offline + 31000, CPU: 30},
		{TS: offline + 61000, CPU: 70},
		{TS: offline + 5*60000, CPU: 90},
	}
	if err := s.InsertMetrics(ctx, "offline", replay); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		ts  int64
		cpu float64
	}{{offline, 20}, {offline + 60000, 70}, {offline + 5*60000, 90}} {
		if cpu, ok := minuteRow(t, s, "offline", c.ts); !ok || cpu != c.cpu {
			t.Errorf("replayed minute %d: got %v %v, want %v", c.ts, cpu, ok, c.cpu)
		}
	}
	if _, ok := minuteRow(t, s, "offline", offline+2*60000); ok {
		t.Error("minutes without samples must stay empty")
	}

	// a late sample for an aggregated minute updates that minute
	if err := s.InsertMetrics(ctx, "online", []MetricPoint{{TS: recent + 2000, CPU: 70}}); err != nil {
		t.Fatal(err)
	}
	if cpu, _ := minuteRow(t, s, "online", recent); cpu != 60 {
		t.Errorf("late sample: got %v, want 60", cpu)
	}

	// the watermark survives a restart
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.InsertMetrics(ctx, "offline", []MetricPoint{{TS: offline + 10*60000, CPU: 40}}); err != nil {
		t.Fatal(err)
	}
	if cpu, ok := minuteRow(t, s, "offline", offline+10*60000); !ok || cpu != 40 {
		t.Errorf("replay after restart: %v %v", cpu, ok)
	}
}
