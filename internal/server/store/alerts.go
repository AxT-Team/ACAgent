package store

import (
	"context"
	"encoding/json"
)

type Channel struct {
	ID        int64             `json:"id"`
	Name      string            `json:"name"`
	Type      string            `json:"type"`
	Config    map[string]string `json:"config"`
	Enabled   bool              `json:"enabled"`
	CreatedAt int64             `json:"created_at"`
}

type AlertRule struct {
	ID         int64   `json:"id"`
	Name       string  `json:"name"`
	Kind       string  `json:"kind"`
	Target     string  `json:"target"`
	Threshold  float64 `json:"threshold"`
	DurationS  int     `json:"duration_s"`
	ChannelIDs []int64 `json:"channel_ids"`
	Enabled    bool    `json:"enabled"`
	CreatedAt  int64   `json:"created_at"`
}

type AlertEvent struct {
	ID         int64   `json:"id"`
	RuleID     int64   `json:"rule_id"`
	RuleName   string  `json:"rule_name"`
	Kind       string  `json:"kind"`
	Target     string  `json:"target"`
	TargetName string  `json:"target_name"`
	State      string  `json:"state"`
	Message    string  `json:"message"`
	Value      float64 `json:"value"`
	StartedAt  int64   `json:"started_at"`
	ResolvedAt int64   `json:"resolved_at"`
}

type Notification struct {
	ID        int64
	ChannelID int64
	Title     string
	Body      string
	Attempts  int
}

// Channels

func (s *Store) ListChannels(ctx context.Context) ([]*Channel, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, name, type, config, enabled, created_at FROM channels ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Channel
	for rows.Next() {
		c := &Channel{}
		var cfg string
		var enabled int
		if err := rows.Scan(&c.ID, &c.Name, &c.Type, &cfg, &enabled, &c.CreatedAt); err != nil {
			return nil, err
		}
		c.Enabled = enabled == 1
		_ = json.Unmarshal([]byte(cfg), &c.Config)
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Store) GetChannel(ctx context.Context, id int64) (*Channel, error) {
	channels, err := s.ListChannels(ctx)
	if err != nil {
		return nil, err
	}
	for _, c := range channels {
		if c.ID == id {
			return c, nil
		}
	}
	return nil, ErrNotFound
}

func (s *Store) SaveChannel(ctx context.Context, c *Channel) error {
	cfg, _ := json.Marshal(c.Config)
	if c.ID == 0 {
		c.CreatedAt = nowMs()
		res, err := s.db.ExecContext(ctx, `INSERT INTO channels (name, type, config, enabled, created_at) VALUES (?, ?, ?, ?, ?)`,
			c.Name, c.Type, string(cfg), boolInt(c.Enabled), c.CreatedAt)
		if err != nil {
			return err
		}
		c.ID, err = res.LastInsertId()
		return err
	}
	_, err := s.db.ExecContext(ctx, `UPDATE channels SET name = ?, type = ?, config = ?, enabled = ? WHERE id = ?`,
		c.Name, c.Type, string(cfg), boolInt(c.Enabled), c.ID)
	return err
}

func (s *Store) DeleteChannel(ctx context.Context, id int64) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM channels WHERE id = ?`, id)
	return err
}

// Rules

func (s *Store) ListAlertRules(ctx context.Context) ([]*AlertRule, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, name, kind, target, threshold, duration_s, channel_ids, enabled, created_at FROM alert_rules ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*AlertRule
	for rows.Next() {
		r := &AlertRule{}
		var channels string
		var enabled int
		if err := rows.Scan(&r.ID, &r.Name, &r.Kind, &r.Target, &r.Threshold, &r.DurationS, &channels, &enabled, &r.CreatedAt); err != nil {
			return nil, err
		}
		r.Enabled = enabled == 1
		_ = json.Unmarshal([]byte(channels), &r.ChannelIDs)
		if r.ChannelIDs == nil {
			r.ChannelIDs = []int64{}
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Store) SaveAlertRule(ctx context.Context, r *AlertRule) error {
	if r.ChannelIDs == nil {
		r.ChannelIDs = []int64{}
	}
	channels, _ := json.Marshal(r.ChannelIDs)
	if r.ID == 0 {
		r.CreatedAt = nowMs()
		res, err := s.db.ExecContext(ctx, `
			INSERT INTO alert_rules (name, kind, target, threshold, duration_s, channel_ids, enabled, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			r.Name, r.Kind, r.Target, r.Threshold, r.DurationS, string(channels), boolInt(r.Enabled), r.CreatedAt)
		if err != nil {
			return err
		}
		r.ID, err = res.LastInsertId()
		return err
	}
	_, err := s.db.ExecContext(ctx, `
		UPDATE alert_rules SET name = ?, kind = ?, target = ?, threshold = ?, duration_s = ?, channel_ids = ?, enabled = ? WHERE id = ?`,
		r.Name, r.Kind, r.Target, r.Threshold, r.DurationS, string(channels), boolInt(r.Enabled), r.ID)
	return err
}

func (s *Store) DeleteAlertRule(ctx context.Context, id int64) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM alert_rules WHERE id = ?`, id)
	return err
}

// Events

func (s *Store) InsertAlertEvent(ctx context.Context, e *AlertEvent) error {
	res, err := s.db.ExecContext(ctx, `
		INSERT INTO alert_events (rule_id, target, target_name, state, message, value, started_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		e.RuleID, e.Target, e.TargetName, e.State, e.Message, e.Value, e.StartedAt)
	if err != nil {
		return err
	}
	e.ID, err = res.LastInsertId()
	return err
}

func (s *Store) ResolveAlertEvent(ctx context.Context, id int64, resolvedAt int64) error {
	_, err := s.db.ExecContext(ctx, `UPDATE alert_events SET state = 'resolved', resolved_at = ? WHERE id = ?`, resolvedAt, id)
	return err
}

// FiringEvents is used to restore engine state after a restart.
func (s *Store) FiringEvents(ctx context.Context) ([]*AlertEvent, error) {
	return s.queryEvents(ctx, `WHERE e.state = 'firing'`, 1000)
}

func (s *Store) RecentEvents(ctx context.Context, limit int) ([]*AlertEvent, error) {
	return s.queryEvents(ctx, ``, limit)
}

func (s *Store) queryEvents(ctx context.Context, where string, limit int) ([]*AlertEvent, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT e.id, e.rule_id, COALESCE(r.name, ''), COALESCE(r.kind, ''), e.target, e.target_name, e.state,
			e.message, e.value, e.started_at, e.resolved_at
		FROM alert_events e LEFT JOIN alert_rules r ON r.id = e.rule_id `+where+`
		ORDER BY e.started_at DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*AlertEvent{}
	for rows.Next() {
		e := &AlertEvent{}
		if err := rows.Scan(&e.ID, &e.RuleID, &e.RuleName, &e.Kind, &e.Target, &e.TargetName, &e.State,
			&e.Message, &e.Value, &e.StartedAt, &e.ResolvedAt); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// Notifications outbox

func (s *Store) EnqueueNotification(ctx context.Context, channelID int64, title, body string) error {
	now := nowMs()
	_, err := s.db.ExecContext(ctx, `INSERT INTO notifications (channel_id, title, body, next_at, created_at) VALUES (?, ?, ?, ?, ?)`,
		channelID, title, body, now, now)
	return err
}

func (s *Store) DueNotifications(ctx context.Context, limit int) ([]Notification, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, channel_id, title, body, attempts FROM notifications
		WHERE status = 'pending' AND next_at <= ? ORDER BY id LIMIT ?`, nowMs(), limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Notification
	for rows.Next() {
		var n Notification
		if err := rows.Scan(&n.ID, &n.ChannelID, &n.Title, &n.Body, &n.Attempts); err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

func (s *Store) MarkNotification(ctx context.Context, id int64, status string, attempts int, nextAt int64, lastErr string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE notifications SET status = ?, attempts = ?, next_at = ?, last_error = ? WHERE id = ?`,
		status, attempts, nextAt, lastErr, id)
	return err
}
