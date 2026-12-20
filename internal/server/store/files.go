package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// FileLimits are the thresholds of a file watch. A nil limit is not
// checked; zero means "anything at all", e.g. any core dump file.
type FileLimits struct {
	TotalBytes   *uint64 `json:"total_bytes"`
	FileCount    *uint64 `json:"file_count"`
	LargestBytes *uint64 `json:"largest_bytes"`
	GrowthBytes  *uint64 `json:"growth_bytes"` // per hour
}

type FileWatch struct {
	ID        int64      `json:"id"`
	Name      string     `json:"name"`
	Agents    []string   `json:"agents"` // empty means every host
	Path      string     `json:"path"`
	Patterns  []string   `json:"patterns"`
	Exclude   []string   `json:"exclude"`
	MaxDepth  uint32     `json:"max_depth"`
	MinAgeS   uint32     `json:"min_age_s"`
	IntervalS uint32     `json:"interval_s"`
	TimeoutS  uint32     `json:"timeout_s"`
	Limits    FileLimits `json:"limits"`
	Enabled   bool       `json:"enabled"`
	CreatedAt int64      `json:"created_at"`
	UpdatedAt int64      `json:"updated_at"`
}

type FileResult struct {
	WatchID      int64  `json:"watch_id"`
	AgentID      string `json:"agent_id"`
	TS           int64  `json:"ts"`
	OK           bool   `json:"ok"`
	TotalBytes   uint64 `json:"total_bytes"`
	FileCount    uint64 `json:"file_count"`
	DirCount     uint64 `json:"dir_count"`
	LargestBytes uint64 `json:"largest_bytes"`
	Truncated    bool   `json:"truncated"`
	Error        string `json:"error"`
}

const fileWatchColumns = `id, name, agents, path, patterns, max_depth, min_age_s, interval_s, timeout_s, limits, enabled, created_at, updated_at, exclude`

func scanFileWatch(row interface{ Scan(...any) error }) (*FileWatch, error) {
	w := &FileWatch{}
	var agents, patterns, limits, exclude string
	var enabled int
	err := row.Scan(&w.ID, &w.Name, &agents, &w.Path, &patterns, &w.MaxDepth, &w.MinAgeS, &w.IntervalS,
		&w.TimeoutS, &limits, &enabled, &w.CreatedAt, &w.UpdatedAt, &exclude)
	if err != nil {
		return nil, err
	}
	w.Enabled = enabled == 1
	_ = json.Unmarshal([]byte(agents), &w.Agents)
	_ = json.Unmarshal([]byte(patterns), &w.Patterns)
	_ = json.Unmarshal([]byte(limits), &w.Limits)
	_ = json.Unmarshal([]byte(exclude), &w.Exclude)
	if w.Exclude == nil {
		w.Exclude = []string{}
	}
	if w.Agents == nil {
		w.Agents = []string{}
	}
	if w.Patterns == nil {
		w.Patterns = []string{}
	}
	return w, nil
}

func (s *Store) ListFileWatches(ctx context.Context) ([]*FileWatch, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+fileWatchColumns+` FROM file_watches ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*FileWatch{}
	for rows.Next() {
		w, err := scanFileWatch(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

func (s *Store) GetFileWatch(ctx context.Context, id int64) (*FileWatch, error) {
	w, err := scanFileWatch(s.db.QueryRowContext(ctx, `SELECT `+fileWatchColumns+` FROM file_watches WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return w, err
}

func (s *Store) SaveFileWatch(ctx context.Context, w *FileWatch) error {
	if w.Agents == nil {
		w.Agents = []string{}
	}
	if w.Patterns == nil {
		w.Patterns = []string{}
	}
	if w.Exclude == nil {
		w.Exclude = []string{}
	}
	agents, _ := json.Marshal(w.Agents)
	patterns, _ := json.Marshal(w.Patterns)
	exclude, _ := json.Marshal(w.Exclude)
	limits, _ := json.Marshal(w.Limits)
	w.UpdatedAt = nowMs()
	if w.ID == 0 {
		w.CreatedAt = w.UpdatedAt
		res, err := s.db.ExecContext(ctx, `
			INSERT INTO file_watches (name, agents, path, patterns, max_depth, min_age_s, interval_s, timeout_s, limits, enabled, created_at, updated_at, exclude)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			w.Name, string(agents), w.Path, string(patterns), w.MaxDepth, w.MinAgeS, w.IntervalS, w.TimeoutS,
			string(limits), boolInt(w.Enabled), w.CreatedAt, w.UpdatedAt, string(exclude))
		if err != nil {
			return err
		}
		w.ID, err = res.LastInsertId()
		return err
	}
	res, err := s.db.ExecContext(ctx, `
		UPDATE file_watches SET name = ?, agents = ?, path = ?, patterns = ?, max_depth = ?, min_age_s = ?,
			interval_s = ?, timeout_s = ?, limits = ?, enabled = ?, updated_at = ?, exclude = ? WHERE id = ?`,
		w.Name, string(agents), w.Path, string(patterns), w.MaxDepth, w.MinAgeS, w.IntervalS, w.TimeoutS,
		string(limits), boolInt(w.Enabled), w.UpdatedAt, string(exclude), w.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) DeleteFileWatch(ctx context.Context, id int64) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM file_watches WHERE id = ?`, id)
	return err
}

func (s *Store) InsertFileResult(ctx context.Context, r FileResult) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO file_results (watch_id, agent_id, ts, ok, total_bytes, file_count, dir_count, largest_bytes, truncated, error)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		r.WatchID, r.AgentID, r.TS, boolInt(r.OK), r.TotalBytes, r.FileCount, r.DirCount, r.LargestBytes,
		boolInt(r.Truncated), r.Error)
	return err
}

// FileResults returns the results of one watch on one host since the given
// duration, oldest first.
func (s *Store) FileResults(ctx context.Context, watchID int64, agentID string, since time.Duration, limit int) ([]FileResult, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT watch_id, agent_id, ts, ok, total_bytes, file_count, dir_count, largest_bytes, truncated, error
		FROM file_results WHERE watch_id = ? AND agent_id = ? AND ts >= ? ORDER BY ts DESC LIMIT ?`,
		watchID, agentID, time.Now().Add(-since).UnixMilli(), limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []FileResult{}
	for rows.Next() {
		var r FileResult
		var ok, truncated int
		if err := rows.Scan(&r.WatchID, &r.AgentID, &r.TS, &ok, &r.TotalBytes, &r.FileCount, &r.DirCount,
			&r.LargestBytes, &truncated, &r.Error); err != nil {
			return nil, err
		}
		r.OK, r.Truncated = ok == 1, truncated == 1
		out = append(out, r)
	}
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out, rows.Err()
}

// LatestFileResults returns the newest result of every watch on every host.
func (s *Store) LatestFileResults(ctx context.Context) ([]FileResult, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT r.watch_id, r.agent_id, r.ts, r.ok, r.total_bytes, r.file_count, r.dir_count, r.largest_bytes, r.truncated, r.error
		FROM file_results r
		JOIN (SELECT watch_id, agent_id, MAX(ts) AS ts FROM file_results GROUP BY watch_id, agent_id) m
			ON m.watch_id = r.watch_id AND m.agent_id = r.agent_id AND m.ts = r.ts`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []FileResult{}
	for rows.Next() {
		var r FileResult
		var ok, truncated int
		if err := rows.Scan(&r.WatchID, &r.AgentID, &r.TS, &ok, &r.TotalBytes, &r.FileCount, &r.DirCount,
			&r.LargestBytes, &truncated, &r.Error); err != nil {
			return nil, err
		}
		r.OK, r.Truncated = ok == 1, truncated == 1
		out = append(out, r)
	}
	return out, rows.Err()
}

// OldestFileResultSince returns the earliest successful result at or after
// the given time, used to compute growth over the last hour.
func (s *Store) OldestFileResultSince(ctx context.Context, watchID int64, agentID string, since int64) (FileResult, bool, error) {
	var r FileResult
	err := s.db.QueryRowContext(ctx, `
		SELECT ts, total_bytes FROM file_results
		WHERE watch_id = ? AND agent_id = ? AND ts >= ? AND ok = 1 AND truncated = 0
		ORDER BY ts LIMIT 1`, watchID, agentID, since).Scan(&r.TS, &r.TotalBytes)
	if errors.Is(err, sql.ErrNoRows) {
		return r, false, nil
	}
	return r, err == nil, err
}
