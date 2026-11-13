package store

import (
	"context"
	"fmt"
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
	for _, p := range points {
		if _, err := stmt.ExecContext(ctx, agentID, p.TS, p.CPU, p.Load1, p.MemUsed, p.SwapUsed, p.DiskUsed,
			p.NetIn, p.NetOut, p.DiskRead, p.DiskWrite, p.TCP, p.UDP, p.Procs); err != nil {
			return err
		}
	}
	return tx.Commit()
}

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

// RollupMinutes aggregates complete minutes of raw data into metrics_1m.
func (s *Store) RollupMinutes(ctx context.Context) error {
	end := time.Now().Truncate(time.Minute).UnixMilli()
	var start int64
	_ = s.db.QueryRowContext(ctx, `SELECT COALESCE(MAX(ts), 0) + 60000 FROM metrics_1m`).Scan(&start)
	if start == 60000 {
		start = 0
	}
	_, err := s.db.ExecContext(ctx, `
		INSERT OR REPLACE INTO metrics_1m (agent_id, `+metricColumns+`)
		SELECT agent_id, (ts / 60000) * 60000,
			AVG(cpu), AVG(load1), AVG(mem_used), AVG(swap_used), AVG(disk_used),
			AVG(net_in), AVG(net_out), AVG(disk_read), AVG(disk_write), AVG(tcp), AVG(udp), AVG(procs)
		FROM metrics_raw WHERE ts >= ? AND ts < ?
		GROUP BY agent_id, ts / 60000`, start, end)
	return err
}

// Prune deletes data older than the configured retention.
func (s *Store) Prune(ctx context.Context, raw, minute, results, files, events time.Duration) error {
	now := time.Now()
	queries := []struct {
		sql string
		age time.Duration
	}{
		{`DELETE FROM metrics_raw WHERE ts < ?`, raw},
		{`DELETE FROM metrics_1m WHERE ts < ?`, minute},
		{`DELETE FROM monitor_results WHERE ts < ?`, results},
		{`DELETE FROM file_results WHERE ts < ?`, files},
		{`DELETE FROM alert_events WHERE started_at < ? AND state = 'resolved'`, events},
		{`DELETE FROM process_events WHERE last_seen < ? AND active = 0 AND handled_at != 0`, events},
		{`DELETE FROM notifications WHERE created_at < ? AND status != 'pending'`, events},
		{`DELETE FROM sessions WHERE expires_at < ?`, 0},
	}
	for _, q := range queries {
		if _, err := s.db.ExecContext(ctx, q.sql, now.Add(-q.age).UnixMilli()); err != nil {
			return err
		}
	}
	return nil
}
