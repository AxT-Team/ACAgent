package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

// MonitorSpec is a flat union of the parameters of every probe type.
type MonitorSpec struct {
	URL             string            `json:"url,omitempty"`
	Method          string            `json:"method,omitempty"`
	Headers         map[string]string `json:"headers,omitempty"`
	Body            string            `json:"body,omitempty"`
	ExpectStatusMin uint32            `json:"expect_status_min,omitempty"`
	ExpectStatusMax uint32            `json:"expect_status_max,omitempty"`
	Keyword         string            `json:"keyword,omitempty"`
	KeywordInvert   bool              `json:"keyword_invert,omitempty"`
	IgnoreTLSError  bool              `json:"ignore_tls_error,omitempty"`
	FollowRedirects bool              `json:"follow_redirects,omitempty"`
	Host            string            `json:"host,omitempty"`
	Port            uint32            `json:"port,omitempty"`
	Count           uint32            `json:"count,omitempty"`
	MaxLoss         float32           `json:"max_loss,omitempty"`
	Name            string            `json:"name,omitempty"`
	RecordType      string            `json:"record_type,omitempty"`
	Resolver        string            `json:"resolver,omitempty"`
	Expect          string            `json:"expect,omitempty"`
	SNI             string            `json:"sni,omitempty"`
	WarnDays        uint32            `json:"warn_days,omitempty"`
}

type Monitor struct {
	ID        int64       `json:"id"`
	Name      string      `json:"name"`
	Type      string      `json:"type"`
	Spec      MonitorSpec `json:"spec"`
	Executor  string      `json:"executor"`
	IntervalS uint32      `json:"interval_s"`
	TimeoutS  uint32      `json:"timeout_s"`
	Retries   int         `json:"retries"`
	Enabled   bool        `json:"enabled"`
	Public    bool        `json:"public"`
	PushToken string      `json:"push_token,omitempty"`
	CreatedAt int64       `json:"created_at"`
	UpdatedAt int64       `json:"updated_at"`
}

type MonitorResult struct {
	MonitorID  int64  `json:"monitor_id"`
	TS         int64  `json:"ts"`
	OK         bool   `json:"ok"`
	LatencyMs  uint32 `json:"latency_ms"`
	StatusCode uint32 `json:"status_code"`
	CertExpire int64  `json:"cert_expire"`
	Error      string `json:"error"`
}

const monitorColumns = `id, name, type, spec, executor, interval_s, timeout_s, retries, enabled, public, push_token, created_at, updated_at`

func scanMonitor(row interface{ Scan(...any) error }) (*Monitor, error) {
	m := &Monitor{}
	var spec string
	var enabled, public int
	err := row.Scan(&m.ID, &m.Name, &m.Type, &spec, &m.Executor, &m.IntervalS, &m.TimeoutS, &m.Retries,
		&enabled, &public, &m.PushToken, &m.CreatedAt, &m.UpdatedAt)
	if err != nil {
		return nil, err
	}
	m.Enabled = enabled == 1
	m.Public = public == 1
	_ = json.Unmarshal([]byte(spec), &m.Spec)
	return m, nil
}

func (s *Store) ListMonitors(ctx context.Context) ([]*Monitor, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+monitorColumns+` FROM monitors ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Monitor
	for rows.Next() {
		m, err := scanMonitor(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *Store) GetMonitor(ctx context.Context, id int64) (*Monitor, error) {
	m, err := scanMonitor(s.db.QueryRowContext(ctx, `SELECT `+monitorColumns+` FROM monitors WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return m, err
}

func (s *Store) MonitorByPushToken(ctx context.Context, token string) (*Monitor, error) {
	m, err := scanMonitor(s.db.QueryRowContext(ctx, `SELECT `+monitorColumns+` FROM monitors WHERE push_token = ? AND type = 'push'`, token))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return m, err
}

func (s *Store) SaveMonitor(ctx context.Context, m *Monitor) error {
	spec, _ := json.Marshal(m.Spec)
	m.UpdatedAt = nowMs()
	if m.ID == 0 {
		m.CreatedAt = m.UpdatedAt
		res, err := s.db.ExecContext(ctx, `
			INSERT INTO monitors (name, type, spec, executor, interval_s, timeout_s, retries, enabled, public, push_token, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			m.Name, m.Type, string(spec), m.Executor, m.IntervalS, m.TimeoutS, m.Retries,
			boolInt(m.Enabled), boolInt(m.Public), m.PushToken, m.CreatedAt, m.UpdatedAt)
		if err != nil {
			return err
		}
		m.ID, err = res.LastInsertId()
		return err
	}
	_, err := s.db.ExecContext(ctx, `
		UPDATE monitors SET name = ?, type = ?, spec = ?, executor = ?, interval_s = ?, timeout_s = ?, retries = ?,
			enabled = ?, public = ?, push_token = ?, updated_at = ? WHERE id = ?`,
		m.Name, m.Type, string(spec), m.Executor, m.IntervalS, m.TimeoutS, m.Retries,
		boolInt(m.Enabled), boolInt(m.Public), m.PushToken, m.UpdatedAt, m.ID)
	return err
}

func (s *Store) DeleteMonitor(ctx context.Context, id int64) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM monitors WHERE id = ?`, id)
	return err
}

// ClearMonitorResults deletes a monitor's check history and keeps the monitor.
func (s *Store) ClearMonitorResults(ctx context.Context, id int64) (int64, error) {
	res, err := s.db.ExecContext(ctx, `DELETE FROM monitor_results WHERE monitor_id = ?`, id)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (s *Store) InsertMonitorResult(ctx context.Context, r MonitorResult) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO monitor_results (monitor_id, ts, ok, latency_ms, status_code, cert_expire, error)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		r.MonitorID, r.TS, boolInt(r.OK), r.LatencyMs, r.StatusCode, r.CertExpire, r.Error)
	return err
}

// InsertMonitorResults stores many results in one transaction, for imports
// and backfills.
func (s *Store) InsertMonitorResults(ctx context.Context, results []MonitorResult) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() {
		_ = tx.Rollback()
	}()
	stmt, err := tx.PrepareContext(ctx, `
		INSERT INTO monitor_results (monitor_id, ts, ok, latency_ms, status_code, cert_expire, error)
		VALUES (?, ?, ?, ?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for _, r := range results {
		if _, err := stmt.ExecContext(ctx, r.MonitorID, r.TS, boolInt(r.OK), r.LatencyMs, r.StatusCode, r.CertExpire, r.Error); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) MonitorResults(ctx context.Context, id int64, since time.Duration, limit int) ([]MonitorResult, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT monitor_id, ts, ok, latency_ms, status_code, cert_expire, error FROM monitor_results
		WHERE monitor_id = ? AND ts >= ? ORDER BY ts DESC LIMIT ?`,
		id, time.Now().Add(-since).UnixMilli(), limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MonitorResult{}
	for rows.Next() {
		var r MonitorResult
		var ok int
		if err := rows.Scan(&r.MonitorID, &r.TS, &ok, &r.LatencyMs, &r.StatusCode, &r.CertExpire, &r.Error); err != nil {
			return nil, err
		}
		r.OK = ok == 1
		out = append(out, r)
	}
	return out, rows.Err()
}

// LatencyBucket summarizes the checks of one monitor in one time bucket.
// Latency statistics only count successful checks; Avg is -1 when none were.
type LatencyBucket struct {
	TS     int64
	Avg    float64
	Min    int64
	Max    int64
	Checks int64
	Failed int64
}

// MonitorLatency buckets the results of the given monitors from `from`
// (unix ms) on into `step` wide buckets, keyed by monitor and bucket start.
func (s *Store) MonitorLatency(ctx context.Context, ids []int64, from int64, step time.Duration) (map[int64]map[int64]LatencyBucket, error) {
	out := make(map[int64]map[int64]LatencyBucket, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	stepMs := step.Milliseconds()
	args := []any{stepMs}
	marks := make([]string, len(ids))
	for i, id := range ids {
		marks[i] = "?"
		args = append(args, id)
	}
	args = append(args, from)
	rows, err := s.db.QueryContext(ctx, `
		SELECT monitor_id, ts / ? AS b, COUNT(*), COUNT(*) - SUM(ok),
			AVG(CASE WHEN ok = 1 THEN latency_ms END),
			MIN(CASE WHEN ok = 1 THEN latency_ms END),
			MAX(CASE WHEN ok = 1 THEN latency_ms END)
		FROM monitor_results
		WHERE monitor_id IN (`+strings.Join(marks, ",")+`) AND ts >= ?
		GROUP BY monitor_id, b`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, b int64
		var lb LatencyBucket
		var avg sql.NullFloat64
		var lo, hi sql.NullInt64
		if err := rows.Scan(&id, &b, &lb.Checks, &lb.Failed, &avg, &lo, &hi); err != nil {
			return nil, err
		}
		lb.TS = b * stepMs
		lb.Avg = -1
		if avg.Valid {
			lb.Avg, lb.Min, lb.Max = avg.Float64, lo.Int64, hi.Int64
		}
		if out[id] == nil {
			out[id] = map[int64]LatencyBucket{}
		}
		out[id][lb.TS] = lb
	}
	return out, rows.Err()
}

// Uptime returns the ratio of successful checks since the given duration.
func (s *Store) Uptime(ctx context.Context, id int64, since time.Duration) (float64, error) {
	var total, ok sql.NullInt64
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*), SUM(ok) FROM monitor_results WHERE monitor_id = ? AND ts >= ?`,
		id, time.Now().Add(-since).UnixMilli()).Scan(&total, &ok)
	if err != nil || total.Int64 == 0 {
		return -1, err
	}
	return float64(ok.Int64) / float64(total.Int64), nil
}

// DayUptime is the number of checks and successful checks in one day.
type DayUptime struct {
	Day   int64 `json:"day"`
	Total int64 `json:"total"`
	OK    int64 `json:"ok"`
}

// DailyUptime returns one bucket per day for the last `days` days, oldest
// first, with days starting at midnight in the zone `offset` east of UTC.
// Day is the start of the day in Unix ms. Days without results have
// Total == 0.
func (s *Store) DailyUptime(ctx context.Context, id int64, days int, offset time.Duration) ([]DayUptime, error) {
	const dayMs = int64(24 * time.Hour / time.Millisecond)
	off := offset.Milliseconds()
	today := (time.Now().UnixMilli() + off) / dayMs
	first := today - int64(days) + 1

	out := make([]DayUptime, days)
	for i := range out {
		out[i].Day = (first+int64(i))*dayMs - off
	}

	rows, err := s.db.QueryContext(ctx, `
		SELECT (ts + ?) / ?, COUNT(*), SUM(ok) FROM monitor_results
		WHERE monitor_id = ? AND ts >= ? GROUP BY (ts + ?) / ?`,
		off, dayMs, id, first*dayMs-off, off, dayMs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var day, total, ok int64
		if err := rows.Scan(&day, &total, &ok); err != nil {
			return nil, err
		}
		if i := day - first; i >= 0 && i < int64(days) {
			out[i].Total = total
			out[i].OK = ok
		}
	}
	return out, rows.Err()
}
