package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

type HostInfo struct {
	Hostname       string `json:"hostname"`
	OS             string `json:"os"`
	Platform       string `json:"platform"`
	Kernel         string `json:"kernel"`
	Arch           string `json:"arch"`
	Virtualization string `json:"virtualization"`
	CPUModel       string `json:"cpu_model"`
	CPUCores       uint32 `json:"cpu_cores"`
	MemTotal       uint64 `json:"mem_total"`
	SwapTotal      uint64 `json:"swap_total"`
	DiskTotal      uint64 `json:"disk_total"`
	BootTime       int64  `json:"boot_time"`
	// Features are the deep monitoring items enabled in the agent's local
	// configuration.
	Features AgentFeatures `json:"features"`
}

type AgentFeatures struct {
	Files          bool     `json:"files"`
	FileRoots      []string `json:"file_roots"`
	Processes      bool     `json:"processes"`
	ProcessCmdline bool     `json:"process_cmdline"`
	Plugins        bool     `json:"plugins"`
}

type Agent struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Group string `json:"group"`
	// Region is a country code set by hand; "" means detect it from RemoteIP.
	Region     string   `json:"region"`
	Note       string   `json:"note"`
	Public     bool     `json:"public"`
	SortOrder  int      `json:"sort_order"`
	HostInfo   HostInfo `json:"host_info"`
	Version    string   `json:"version"`
	Endpoint   string   `json:"endpoint"`
	RemoteIP   string   `json:"remote_ip"`
	LastSeq    uint64   `json:"-"`
	LastSeenAt int64    `json:"last_seen_at"`
	CreatedAt  int64    `json:"created_at"`
}

type AgentPatch struct {
	Name      *string `json:"name"`
	Group     *string `json:"group"`
	Region    *string `json:"region"`
	Note      *string `json:"note"`
	Public    *bool   `json:"public"`
	SortOrder *int    `json:"sort_order"`
}

const agentColumns = `id, name, group_name, region, note, public, sort_order, host_info, version, endpoint, remote_ip, last_seq, last_seen_at, created_at`

func scanAgent(row interface{ Scan(...any) error }) (*Agent, error) {
	a := &Agent{}
	var hostInfo string
	var public int
	err := row.Scan(&a.ID, &a.Name, &a.Group, &a.Region, &a.Note, &public, &a.SortOrder, &hostInfo,
		&a.Version, &a.Endpoint, &a.RemoteIP, &a.LastSeq, &a.LastSeenAt, &a.CreatedAt)
	if err != nil {
		return nil, err
	}
	a.Public = public == 1
	_ = json.Unmarshal([]byte(hostInfo), &a.HostInfo)
	return a, nil
}

func (s *Store) CreateAgent(ctx context.Context, id, name, group, tokenHash string) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO agents (id, name, group_name, token_hash, created_at) VALUES (?, ?, ?, ?, ?)`,
		id, name, group, tokenHash, nowMs())
	return err
}

func (s *Store) ListAgents(ctx context.Context) ([]*Agent, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+agentColumns+` FROM agents ORDER BY sort_order, created_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Agent
	for rows.Next() {
		a, err := scanAgent(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (s *Store) GetAgent(ctx context.Context, id string) (*Agent, error) {
	a, err := scanAgent(s.db.QueryRowContext(ctx, `SELECT `+agentColumns+` FROM agents WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return a, err
}

func (s *Store) AgentByTokenHash(ctx context.Context, tokenHash string) (*Agent, error) {
	a, err := scanAgent(s.db.QueryRowContext(ctx, `SELECT `+agentColumns+` FROM agents WHERE token_hash = ?`, tokenHash))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return a, err
}

func (s *Store) PatchAgent(ctx context.Context, id string, p AgentPatch) error {
	a, err := s.GetAgent(ctx, id)
	if err != nil {
		return err
	}
	if p.Name != nil {
		a.Name = *p.Name
	}
	if p.Group != nil {
		a.Group = *p.Group
	}
	if p.Region != nil {
		a.Region = *p.Region
	}
	if p.Note != nil {
		a.Note = *p.Note
	}
	if p.Public != nil {
		a.Public = *p.Public
	}
	if p.SortOrder != nil {
		a.SortOrder = *p.SortOrder
	}
	_, err = s.db.ExecContext(ctx, `UPDATE agents SET name = ?, group_name = ?, region = ?, note = ?, public = ?, sort_order = ? WHERE id = ?`,
		a.Name, a.Group, a.Region, a.Note, boolInt(a.Public), a.SortOrder, id)
	return err
}

func (s *Store) SetAgentToken(ctx context.Context, id, tokenHash string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE agents SET token_hash = ? WHERE id = ?`, tokenHash, id)
	return err
}

func (s *Store) DeleteAgent(ctx context.Context, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() {
		_ = tx.Rollback()
	}()
	for _, q := range []string{
		`DELETE FROM metrics_raw WHERE agent_id = ?`,
		`DELETE FROM metrics_1m WHERE agent_id = ?`,
		`DELETE FROM process_whitelist WHERE agent_id = ?`,
		`DELETE FROM agents WHERE id = ?`,
	} {
		if _, err := tx.ExecContext(ctx, q, id); err != nil {
			return err
		}
	}
	// Monitors the host ran are paused rather than handed to the server:
	// their targets are often only reachable from that host's network, and
	// the server silently probing them instead would change their meaning.
	if _, err := tx.ExecContext(ctx, `UPDATE monitors SET executor = 'server', enabled = 0, updated_at = ? WHERE executor = ?`,
		nowMs(), id); err != nil {
		return err
	}
	return tx.Commit()
}

// UpdateAgentConnection records data from the agent's Hello.
func (s *Store) UpdateAgentConnection(ctx context.Context, id string, info HostInfo, version, endpoint, remoteIP string) error {
	data, _ := json.Marshal(info)
	_, err := s.db.ExecContext(ctx, `UPDATE agents SET host_info = ?, version = ?, endpoint = ?, remote_ip = ?, last_seen_at = ? WHERE id = ?`,
		string(data), version, endpoint, remoteIP, nowMs(), id)
	return err
}

func (s *Store) UpdateAgentSeq(ctx context.Context, id string, seq uint64) error {
	_, err := s.db.ExecContext(ctx, `UPDATE agents SET last_seq = ?, last_seen_at = ? WHERE id = ?`, seq, nowMs(), id)
	return err
}
