package store

import (
	"context"
	"fmt"
	"slices"
	"time"
)

type MetricPoint struct {
	TS        int64   `json:"ts"`
	CPU       float64 `json:"cpu"`
	Load1     float64 `json:"load1"`
	MemUsed   int64   `json:"mem_used"`
	SwapUsed  int64   `json:"swap_used"`
	DiskUsed  int64   `json:"disk_used"`
	NetIn     int64   `json:"net_in"`
	NetOut    int64   `json:"net_out"`
	DiskRead  int64   `json:"disk_read"`
	DiskWrite int64   `json:"disk_write"`
	TCP       int64   `json:"tcp"`
	UDP       int64   `json:"udp"`
	Procs     int64   `json:"procs"`
}

const metricColumns = `ts, cpu, load1, mem_used, swap_used, disk_used, net_in, net_out, disk_read, disk_write, tcp, udp, procs`

func (s *Store) InsertMetrics(ctx context.Context, agentID string, points []MetricPoint) error {
	s.rollMu.Lock()
	defer s.rollMu.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() {
		_ = tx.Rollback()
	}()
	stmt, err := tx.PrepareContext(ctx, `INSERT OR IGNORE INTO metrics_raw (agent_id, `+metricColumns+`) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	var late []int64
	for _, p := range points {
		if _, err := stmt.ExecContext(ctx, agentID, p.TS, p.CPU, p.Load1, p.MemUsed, p.SwapUsed, p.DiskUsed,
			p.NetIn, p.NetOut, p.DiskRead, p.DiskWrite, p.TCP, p.UDP, p.Procs); err != nil {
			return err
		}
		if p.TS < s.rolledUntil {
			late = append(late, p.TS/minuteMs*minuteMs)
		}
	}
	// Samples for minutes the rollup has already passed (reports buffered
	// while the agent was offline, late arrivals) are aggregated now, or
	// those minutes would stay missing from the long-range history.
	slices.Sort(late)
	late = slices.Compact(late)
	for i := 0; i < len(late); {
		j := i + 1
		for j < len(late) && late[j] == late[j-1]+minuteMs {
			j++
		}
		if _, err := tx.ExecContext(ctx, rollupSQL+` AND agent_id = ? GROUP BY agent_id, ts / 60000`,
			late[i], late[j-1]+minuteMs, agentID); err != nil {
			return err
		}
		i = j
	}
	return tx.Commit()
}

const minuteMs = 60_000

// rollupSQL averages raw samples in [?, ?) into minute rows; callers add
// the remaining conditions and the GROUP BY.
const rollupSQL = `
	INSERT OR REPLACE INTO metrics_1m (agent_id, ` + metricColumns + `)
	SELECT agent_id, (ts / 60000) * 60000,
		AVG(cpu), AVG(load1), AVG(mem_used), AVG(swap_used), AVG(disk_used),
		AVG(net_in), AVG(net_out), AVG(disk_read), AVG(disk_write), AVG(tcp), AVG(udp), AVG(procs)
	FROM metrics_raw WHERE ts >= ? AND ts < ?`

// QueryMetrics returns averaged points in buckets of the given width. Raw
// data is used for short ranges, minute rollups for longer ones.
func (s *Store) QueryMetrics(ctx context.Context, agentID string, since time.Duration, bucket time.Duration) ([]MetricPoint, error) {
	table := "metrics_raw"
	if since > 24*time.Hour {
		table = "metrics_1m"
	}
	bucketMs := max(bucket.Milliseconds(), 1000)
	from := time.Now().Add(-since).UnixMilli()

	query := fmt.Sprintf(`
		SELECT (ts / %[1]d) * %[1]d AS b,
			AVG(cpu), AVG(load1), CAST(AVG(mem_used) AS INTEGER), CAST(AVG(swap_used) AS INTEGER),
			CAST(AVG(disk_used) AS INTEGER), CAST(AVG(net_in) AS INTEGER), CAST(AVG(net_out) AS INTEGER),
			CAST(AVG(disk_read) AS INTEGER), CAST(AVG(disk_write) AS INTEGER),
			CAST(AVG(tcp) AS INTEGER), CAST(AVG(udp) AS INTEGER), CAST(AVG(procs) AS INTEGER)
		FROM %[2]s WHERE agent_id = ? AND ts >= ?
		GROUP BY b ORDER BY b`, bucketMs, table)

	rows, err := s.db.QueryContext(ctx, query, agentID, from)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MetricPoint{}
	for rows.Next() {
		var p MetricPoint
		if err := rows.Scan(&p.TS, &p.CPU, &p.Load1, &p.MemUsed, &p.SwapUsed, &p.DiskUsed, &p.NetIn, &p.NetOut,
			&p.DiskRead, &p.DiskWrite, &p.TCP, &p.UDP, &p.Procs); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// RollupMinutes aggregates the complete minutes of raw data received since
// the previous run into metrics_1m. Samples that arrive later for minutes
// already aggregated are handled by InsertMetrics.
func (s *Store) RollupMinutes(ctx context.Context) error {
	s.rollMu.Lock()
	defer s.rollMu.Unlock()
	end := time.Now().Truncate(time.Minute).UnixMilli()
	if end <= s.rolledUntil {
		return nil
	}
	if _, err := s.db.ExecContext(ctx, rollupSQL+` GROUP BY agent_id, ts / 60000`, s.rolledUntil, end); err != nil {
		return err
	}
	s.rolledUntil = end
	return nil
}

// Prune deletes data older than the retention and returns how many rows
// it removed.
func (s *Store) Prune(ctx context.Context, r Retention) (int64, error) {
	now := time.Now()
	queries := []struct {
		sql string
		age time.Duration
	}{
		{`DELETE FROM metrics_raw WHERE ts < ?`, r.Raw},
		{`DELETE FROM metrics_1m WHERE ts < ?`, r.Minute},
		{`DELETE FROM monitor_results WHERE ts < ?`, r.Results},
		{`DELETE FROM file_results WHERE ts < ?`, r.Files},
		{`DELETE FROM plugin_reports WHERE ts < ?`, r.Results},
		{`DELETE FROM alert_events WHERE started_at < ? AND state = 'resolved'`, r.Events},
		{`DELETE FROM process_events WHERE last_seen < ? AND active = 0 AND handled_at != 0`, r.Events},
		{`DELETE FROM notifications WHERE created_at < ? AND status != 'pending'`, r.Events},
		{`DELETE FROM sessions WHERE expires_at < ?`, 0},
	}
	var deleted int64
	for _, q := range queries {
		res, err := s.db.ExecContext(ctx, q.sql, now.Add(-q.age).UnixMilli())
		if err != nil {
			return deleted, err
		}
		n, _ := res.RowsAffected()
		deleted += n
	}
	s.lastPrune.Store(now.UnixMilli())
	return deleted, nil
}
