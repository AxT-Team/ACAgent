package store

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"time"
)

// Retention is how long each kind of history is kept.
type Retention struct {
	Raw     time.Duration // full-resolution host metrics
	Minute  time.Duration // one-minute host metrics
	Results time.Duration // monitor results and plugin reports
	Files   time.Duration // file watch results
	Events  time.Duration // closed alerts, handled process events, sent notifications
}

const (
	retentionKey   = "retention"
	lastCompactKey = "db_last_compact"
)

type retentionHours struct {
	Raw     int64 `json:"raw"`
	Minute  int64 `json:"minute"`
	Results int64 `json:"results"`
	Files   int64 `json:"files"`
	Events  int64 `json:"events"`
}

// RetentionOverride returns the retention saved from the console; ok is
// false when none was saved and the configuration file applies.
func (s *Store) RetentionOverride(ctx context.Context) (r Retention, ok bool, err error) {
	raw, err := s.Setting(ctx, retentionKey)
	if errors.Is(err, ErrNotFound) {
		return r, false, nil
	}
	if err != nil {
		return r, false, err
	}
	var h retentionHours
	if json.Unmarshal(raw, &h) != nil || h.Raw <= 0 || h.Minute <= 0 || h.Results <= 0 || h.Files <= 0 || h.Events <= 0 {
		return r, false, nil
	}
	return Retention{
		Raw: hours(h.Raw), Minute: hours(h.Minute), Results: hours(h.Results), Files: hours(h.Files), Events: hours(h.Events),
	}, true, nil
}

func (s *Store) SetRetentionOverride(ctx context.Context, r Retention) error {
	raw, _ := json.Marshal(retentionHours{
		Raw: int64(r.Raw / time.Hour), Minute: int64(r.Minute / time.Hour), Results: int64(r.Results / time.Hour),
		Files: int64(r.Files / time.Hour), Events: int64(r.Events / time.Hour),
	})
	return s.SetSetting(ctx, retentionKey, raw)
}

// ClearRetentionOverride goes back to the configuration file.
func (s *Store) ClearRetentionOverride(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM settings WHERE key = ?`, retentionKey)
	return err
}

// EffectiveRetention is the saved retention, or def when none was saved.
func (s *Store) EffectiveRetention(ctx context.Context, def Retention) Retention {
	if r, ok, err := s.RetentionOverride(ctx); err == nil && ok {
		return r
	}
	return def
}

func hours(n int64) time.Duration { return time.Duration(n) * time.Hour }

// TableStat describes one history table.
type TableStat struct {
	Name   string `json:"name"`
	Rows   int64  `json:"rows"`
	Oldest int64  `json:"oldest"` // unix ms, 0 when empty
}

// DBStats describes the database file.
type DBStats struct {
	Size        int64       `json:"size"`      // main file, bytes
	WALSize     int64       `json:"wal_size"`  // write-ahead log, bytes
	FreeSize    int64       `json:"free_size"` // unused pages a compaction returns
	Tables      []TableStat `json:"tables"`
	LastPrune   int64       `json:"last_prune"`
	LastCompact int64       `json:"last_compact"`
}

var historyTables = []struct{ name, ts string }{
	{"metrics_raw", "ts"},
	{"metrics_1m", "ts"},
	{"monitor_results", "ts"},
	{"file_results", "ts"},
	{"plugin_reports", "ts"},
	{"alert_events", "started_at"},
	{"process_events", "last_seen"},
	{"notifications", "created_at"},
}

func (s *Store) DBStats(ctx context.Context) (*DBStats, error) {
	st := &DBStats{Tables: []TableStat{}, LastPrune: s.lastPrune.Load()}
	var pages, pageSize, free int64
	if err := s.db.QueryRowContext(ctx, `PRAGMA page_count`).Scan(&pages); err != nil {
		return nil, err
	}
	if err := s.db.QueryRowContext(ctx, `PRAGMA page_size`).Scan(&pageSize); err != nil {
		return nil, err
	}
	if err := s.db.QueryRowContext(ctx, `PRAGMA freelist_count`).Scan(&free); err != nil {
		return nil, err
	}
	st.Size, st.FreeSize = pages*pageSize, free*pageSize
	if fi, err := os.Stat(s.path + "-wal"); err == nil {
		st.WALSize = fi.Size()
	}
	for _, t := range historyTables {
		ts := TableStat{Name: t.name}
		if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*), COALESCE(MIN(`+t.ts+`), 0) FROM `+t.name).Scan(&ts.Rows, &ts.Oldest); err != nil {
			return nil, err
		}
		st.Tables = append(st.Tables, ts)
	}
	if raw, err := s.Setting(ctx, lastCompactKey); err == nil {
		_ = json.Unmarshal(raw, &st.LastCompact)
	}
	return st, nil
}

// Compact rewrites the database file so the space of deleted rows goes
// back to the disk. Every other query waits until it finishes, and it
// needs free disk space of about the size of the database.
func (s *Store) Compact(ctx context.Context) error {
	if !s.compacting.CompareAndSwap(false, true) {
		return ErrBusy
	}
	defer s.compacting.Store(false)
	if _, err := s.db.ExecContext(ctx, `VACUUM`); err != nil {
		return err
	}
	if _, err := s.db.ExecContext(ctx, `PRAGMA wal_checkpoint(TRUNCATE)`); err != nil {
		return err
	}
	raw, _ := json.Marshal(nowMs())
	return s.SetSetting(ctx, lastCompactKey, raw)
}
