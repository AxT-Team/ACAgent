package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// PluginReportsKept is how many reports are kept per plugin and host.
const PluginReportsKept = 500

// Plugin is an installed plugin package. ID is the SHA-256 of the package.
type Plugin struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Title       string `json:"title"`
	Version     string `json:"version"`
	Description string `json:"description"`
	Author      string `json:"author"`
	Homepage    string `json:"homepage"`
	Mode        string `json:"mode"`
	IntervalS   int    `json:"interval_s"`
	HasPage     bool   `json:"has_page"`
	Size        int64  `json:"size"`
	Source      string `json:"source"` // upload, or the URL it was installed from
	// Enabled plugins are sent to their hosts. A host still runs one only
	// after it was trusted there.
	Enabled     bool     `json:"enabled"`
	AllAgents   bool     `json:"all_agents"`
	Agents      []string `json:"agents"`
	Config      string   `json:"config"` // JSON passed to the plugin
	InstalledAt int64    `json:"installed_at"`
	// Permissions is the panel data the plugin page asks to read. The
	// console only serves it once Granted is set, which is per package: an
	// update starts ungranted.
	Permissions []string `json:"permissions"`
	Granted     bool     `json:"granted"`
	// PanelOnly plugins have nothing to run on hosts.
	PanelOnly bool `json:"panel_only"`
}

type PluginState struct {
	PluginID  string `json:"plugin_id"`
	AgentID   string `json:"agent_id"`
	State     string `json:"state"`
	Error     string `json:"error"`
	UpdatedAt int64  `json:"updated_at"`
}

type PluginReport struct {
	PluginID   string          `json:"plugin_id"`
	AgentID    string          `json:"agent_id"`
	TS         int64           `json:"ts"`
	OK         bool            `json:"ok"`
	Data       json.RawMessage `json:"data"`
	Error      string          `json:"error"`
	DurationMs uint32          `json:"duration_ms"`
}

const pluginCols = `id, name, title, version, description, author, homepage, mode, interval_s, has_page, size, source, enabled, all_agents, agents, config, installed_at, permissions, granted, panel_only`

func scanPlugin(row interface{ Scan(...any) error }) (*Plugin, error) {
	p := &Plugin{}
	var agents, perms string
	err := row.Scan(&p.ID, &p.Name, &p.Title, &p.Version, &p.Description, &p.Author, &p.Homepage, &p.Mode, &p.IntervalS,
		&p.HasPage, &p.Size, &p.Source, &p.Enabled, &p.AllAgents, &agents, &p.Config, &p.InstalledAt, &perms, &p.Granted, &p.PanelOnly)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal([]byte(agents), &p.Agents)
	if p.Agents == nil {
		p.Agents = []string{}
	}
	_ = json.Unmarshal([]byte(perms), &p.Permissions)
	if p.Permissions == nil {
		p.Permissions = []string{}
	}
	return p, nil
}

func (s *Store) ListPlugins(ctx context.Context) ([]*Plugin, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+pluginCols+` FROM plugins ORDER BY title, name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Plugin{}
	for rows.Next() {
		p, err := scanPlugin(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *Store) GetPlugin(ctx context.Context, id string) (*Plugin, error) {
	return scanPlugin(s.db.QueryRowContext(ctx, `SELECT `+pluginCols+` FROM plugins WHERE id = ?`, id))
}

// InstallPlugin stores p. Another version of the same plugin is replaced
// and its ID returned; the new version keeps the old targets and config,
// and its states start over because every host has to trust the new ID.
func (s *Store) InstallPlugin(ctx context.Context, p *Plugin) (replaced string, err error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer func() { _ = tx.Rollback() }()
	old, err := scanPlugin(tx.QueryRowContext(ctx, `SELECT `+pluginCols+` FROM plugins WHERE name = ?`, p.Name))
	switch {
	case err == nil:
		p.Enabled, p.AllAgents, p.Agents, p.Config = old.Enabled, old.AllAgents, old.Agents, old.Config
		if old.ID != p.ID {
			replaced = old.ID
		} else {
			p.Granted = old.Granted
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM plugins WHERE id = ?`, old.ID); err != nil {
			return "", err
		}
	case !errors.Is(err, ErrNotFound):
		return "", err
	}
	if p.Agents == nil {
		p.Agents = []string{}
	}
	if p.Permissions == nil {
		p.Permissions = []string{}
	}
	agents, _ := json.Marshal(p.Agents)
	perms, _ := json.Marshal(p.Permissions)
	p.InstalledAt = nowMs()
	_, err = tx.ExecContext(ctx, `INSERT INTO plugins (`+pluginCols+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		p.ID, p.Name, p.Title, p.Version, p.Description, p.Author, p.Homepage, p.Mode, p.IntervalS,
		p.HasPage, p.Size, p.Source, p.Enabled, p.AllAgents, string(agents), p.Config, p.InstalledAt, string(perms), p.Granted, p.PanelOnly)
	if err != nil {
		return "", err
	}
	return replaced, tx.Commit()
}

// UpdatePluginTargets saves where a plugin runs and its config.
func (s *Store) UpdatePluginTargets(ctx context.Context, p *Plugin) error {
	agents, _ := json.Marshal(p.Agents)
	res, err := s.db.ExecContext(ctx, `UPDATE plugins SET enabled = ?, all_agents = ?, agents = ?, config = ?, granted = ? WHERE id = ?`,
		p.Enabled, p.AllAgents, string(agents), p.Config, p.Granted, p.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) DeletePlugin(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM plugins WHERE id = ?`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) SetPluginState(ctx context.Context, st PluginState) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO plugin_states (plugin_id, agent_id, state, error, updated_at) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT (plugin_id, agent_id) DO UPDATE SET state = excluded.state, error = excluded.error, updated_at = excluded.updated_at`,
		st.PluginID, st.AgentID, st.State, st.Error, nowMs())
	return err
}

// DeletePluginState forgets a host's state and reports for a plugin it no
// longer runs.
func (s *Store) DeletePluginState(ctx context.Context, pluginID, agentID string) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM plugin_states WHERE plugin_id = ? AND agent_id = ?`, pluginID, agentID); err != nil {
		return err
	}
	_, err := s.db.ExecContext(ctx, `DELETE FROM plugin_reports WHERE plugin_id = ? AND agent_id = ?`, pluginID, agentID)
	return err
}

func (s *Store) ListPluginStates(ctx context.Context) ([]PluginState, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT plugin_id, agent_id, state, error, updated_at FROM plugin_states`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PluginState{}
	for rows.Next() {
		var st PluginState
		if err := rows.Scan(&st.PluginID, &st.AgentID, &st.State, &st.Error, &st.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, st)
	}
	return out, rows.Err()
}

func (s *Store) AddPluginReport(ctx context.Context, r PluginReport) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO plugin_reports (plugin_id, agent_id, ts, ok, data, error, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		r.PluginID, r.AgentID, r.TS, r.OK, string(r.Data), r.Error, r.DurationMs)
	if err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx, `
		DELETE FROM plugin_reports WHERE plugin_id = ?1 AND agent_id = ?2 AND id <= (
			SELECT id FROM plugin_reports WHERE plugin_id = ?1 AND agent_id = ?2 ORDER BY id DESC LIMIT 1 OFFSET ?3)`,
		r.PluginID, r.AgentID, PluginReportsKept)
	return err
}

func scanReports(rows *sql.Rows) ([]PluginReport, error) {
	defer rows.Close()
	out := []PluginReport{}
	for rows.Next() {
		var r PluginReport
		var data string
		if err := rows.Scan(&r.PluginID, &r.AgentID, &r.TS, &r.OK, &data, &r.Error, &r.DurationMs); err != nil {
			return nil, err
		}
		if data != "" {
			r.Data = json.RawMessage(data)
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// LatestPluginReports returns the newest report of every host for a plugin.
func (s *Store) LatestPluginReports(ctx context.Context, pluginID string) ([]PluginReport, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT plugin_id, agent_id, ts, ok, data, error, duration_ms FROM plugin_reports
		WHERE id IN (SELECT MAX(id) FROM plugin_reports WHERE plugin_id = ? GROUP BY agent_id)`, pluginID)
	if err != nil {
		return nil, err
	}
	return scanReports(rows)
}

// PluginReports returns a host's reports for a plugin, newest first.
func (s *Store) PluginReports(ctx context.Context, pluginID, agentID string, limit int) ([]PluginReport, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT plugin_id, agent_id, ts, ok, data, error, duration_ms FROM plugin_reports
		WHERE plugin_id = ? AND agent_id = ? ORDER BY id DESC LIMIT ?`, pluginID, agentID, limit)
	if err != nil {
		return nil, err
	}
	return scanReports(rows)
}
