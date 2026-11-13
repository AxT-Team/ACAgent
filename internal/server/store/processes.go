package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
)

// ProcessRule is a whitelist entry. Pattern is a glob matched against the
// executable path, or the process name when the path is unknown.
type ProcessRule struct {
	ID        int64  `json:"id"`
	AgentID   string `json:"agent_id"` // empty means every host
	Pattern   string `json:"pattern"`
	User      string `json:"user"` // empty means any user
	Note      string `json:"note"`
	Source    string `json:"source"` // manual | snapshot
	CreatedAt int64  `json:"created_at"`
}

type ProcessEvent struct {
	ID        int64   `json:"id"`
	AgentID   string  `json:"agent_id"`
	Kind      string  `json:"kind"`
	Key       string  `json:"key"`
	Name      string  `json:"name"`
	Exe       string  `json:"exe"`
	User      string  `json:"user"`
	PID       int32   `json:"pid"`
	Parent    string  `json:"parent"`
	Cmdline   string  `json:"cmdline"`
	Value     float64 `json:"value"`
	FirstSeen int64   `json:"first_seen"`
	LastSeen  int64   `json:"last_seen"`
	Active    bool    `json:"active"`
	HandledAt int64   `json:"handled_at"`
}

// Settings

func (s *Store) Setting(ctx context.Context, key string) ([]byte, error) {
	var v string
	err := s.db.QueryRowContext(ctx, `SELECT value FROM settings WHERE key = ?`, key).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return []byte(v), err
}

func (s *Store) SetSetting(ctx context.Context, key string, value []byte) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
		ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
		key, string(value), nowMs())
	return err
}

// Whitelist

func (s *Store) ListProcessRules(ctx context.Context) ([]*ProcessRule, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, agent_id, pattern, user, note, source, created_at FROM process_whitelist ORDER BY agent_id, pattern`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*ProcessRule{}
	for rows.Next() {
		r := &ProcessRule{}
		if err := rows.Scan(&r.ID, &r.AgentID, &r.Pattern, &r.User, &r.Note, &r.Source, &r.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// AddProcessRules inserts entries, skipping ones that already exist with the
// same host, pattern and user.
func (s *Store) AddProcessRules(ctx context.Context, rules []*ProcessRule) (int, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer func() {
		_ = tx.Rollback()
	}()
	added := 0
	now := nowMs()
	for _, r := range rules {
		var exists int
		err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM process_whitelist WHERE agent_id = ? AND pattern = ? AND user = ?`,
			r.AgentID, r.Pattern, r.User).Scan(&exists)
		if err != nil {
			return 0, err
		}
		if exists > 0 {
			continue
		}
		r.CreatedAt = now
		res, err := tx.ExecContext(ctx, `INSERT INTO process_whitelist (agent_id, pattern, user, note, source, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
			r.AgentID, r.Pattern, r.User, r.Note, r.Source, r.CreatedAt)
		if err != nil {
			return 0, err
		}
		r.ID, _ = res.LastInsertId()
		added++
	}
	return added, tx.Commit()
}

func (s *Store) DeleteProcessRule(ctx context.Context, id int64) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM process_whitelist WHERE id = ?`, id)
	return err
}

// ClearSnapshotRules removes the entries a host's snapshot created, before a
// new baseline replaces them. Manual entries are kept.
func (s *Store) ClearSnapshotRules(ctx context.Context, agentID string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM process_whitelist WHERE agent_id = ? AND source = 'snapshot'`, agentID)
	return err
}

// Baselines

func (s *Store) ProcessBaselines(ctx context.Context) (map[string]int64, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT agent_id, created_at FROM process_baselines`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int64{}
	for rows.Next() {
		var id string
		var at int64
		if err := rows.Scan(&id, &at); err != nil {
			return nil, err
		}
		out[id] = at
	}
	return out, rows.Err()
}

func (s *Store) SetProcessBaseline(ctx context.Context, agentID string, at int64) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO process_baselines (agent_id, created_at) VALUES (?, ?)
		ON CONFLICT (agent_id) DO UPDATE SET created_at = excluded.created_at`, agentID, at)
	return err
}

// Events

const processEventColumns = `id, agent_id, kind, key, name, exe, user, pid, parent, cmdline, value, first_seen, last_seen, active, handled_at`

func (s *Store) queryProcessEvents(ctx context.Context, where string, args ...any) ([]*ProcessEvent, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+processEventColumns+` FROM process_events `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*ProcessEvent{}
	for rows.Next() {
		e := &ProcessEvent{}
		var active int
		if err := rows.Scan(&e.ID, &e.AgentID, &e.Kind, &e.Key, &e.Name, &e.Exe, &e.User, &e.PID, &e.Parent,
			&e.Cmdline, &e.Value, &e.FirstSeen, &e.LastSeen, &active, &e.HandledAt); err != nil {
			return nil, err
		}
		e.Active = active == 1
		out = append(out, e)
	}
	return out, rows.Err()
}

// OpenProcessEvents returns events still running or not yet handled.
func (s *Store) OpenProcessEvents(ctx context.Context) ([]*ProcessEvent, error) {
	return s.queryProcessEvents(ctx, `WHERE active = 1 OR handled_at = 0 ORDER BY id`)
}

func (s *Store) RecentProcessEvents(ctx context.Context, agentID string, limit int) ([]*ProcessEvent, error) {
	if agentID != "" {
		return s.queryProcessEvents(ctx, `WHERE agent_id = ? ORDER BY last_seen DESC LIMIT ?`, agentID, limit)
	}
	return s.queryProcessEvents(ctx, `ORDER BY last_seen DESC LIMIT ?`, limit)
}

func (s *Store) GetProcessEvent(ctx context.Context, id int64) (*ProcessEvent, error) {
	list, err := s.queryProcessEvents(ctx, `WHERE id = ?`, id)
	if err != nil {
		return nil, err
	}
	if len(list) == 0 {
		return nil, ErrNotFound
	}
	return list[0], nil
}

func (s *Store) InsertProcessEvent(ctx context.Context, e *ProcessEvent) error {
	res, err := s.db.ExecContext(ctx, `
		INSERT INTO process_events (agent_id, kind, key, name, exe, user, pid, parent, cmdline, value, first_seen, last_seen, active, handled_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		e.AgentID, e.Kind, e.Key, e.Name, e.Exe, e.User, e.PID, e.Parent, e.Cmdline, e.Value,
		e.FirstSeen, e.LastSeen, boolInt(e.Active), e.HandledAt)
	if err != nil {
		return err
	}
	e.ID, err = res.LastInsertId()
	return err
}

func (s *Store) UpdateProcessEvent(ctx context.Context, e *ProcessEvent) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE process_events SET pid = ?, parent = ?, cmdline = ?, value = ?, last_seen = ?, active = ?, handled_at = ?
		WHERE id = ?`,
		e.PID, e.Parent, e.Cmdline, e.Value, e.LastSeen, boolInt(e.Active), e.HandledAt, e.ID)
	return err
}

// HandleProcessEvents marks events handled. With no ids, every unhandled
// event of the host (or of all hosts) is handled.
func (s *Store) HandleProcessEvents(ctx context.Context, agentID string, ids []int64, at int64) error {
	if len(ids) > 0 {
		marks := strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")
		args := []any{at}
		for _, id := range ids {
			args = append(args, id)
		}
		_, err := s.db.ExecContext(ctx, `UPDATE process_events SET handled_at = ? WHERE handled_at = 0 AND id IN (`+marks+`)`, args...)
		return err
	}
	if agentID != "" {
		_, err := s.db.ExecContext(ctx, `UPDATE process_events SET handled_at = ? WHERE handled_at = 0 AND agent_id = ?`, at, agentID)
		return err
	}
	_, err := s.db.ExecContext(ctx, `UPDATE process_events SET handled_at = ? WHERE handled_at = 0`, at)
	return err
}
