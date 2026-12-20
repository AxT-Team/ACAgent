package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// StatusGroup bundles hosts and monitors into one public status page,
// served at /status/{slug} and optionally on its own domain.
type StatusGroup struct {
	ID          int64    `json:"id"`
	Name        string   `json:"name"`
	Slug        string   `json:"slug"`
	Description string   `json:"description"`
	Domain      string   `json:"domain"`
	Public      bool     `json:"public"`
	SortOrder   int      `json:"sort_order"`
	Agents      []string `json:"agents"`
	Monitors    []int64  `json:"monitors"`
	// Groups are shown folded on this group's status page; one level deep.
	Groups    []int64     `json:"groups"`
	Theme     StatusTheme `json:"theme"`
	CreatedAt int64       `json:"created_at"`
	UpdatedAt int64       `json:"updated_at"`
}

// StatusTheme customizes the look of a public status page. Every field is
// optional; the zero value is the default page. Custom HTML and JavaScript
// only ever run inside the sandboxed status document.
type StatusTheme struct {
	Preset     string `json:"preset"`
	Mode       string `json:"mode"` // auto | light | dark
	ModeToggle bool   `json:"mode_toggle"`
	Accent     string `json:"accent"` // #rrggbb
	Radius     string `json:"radius"`
	Font       string `json:"font"`
	Width      string `json:"width"`
	Background string `json:"background"`

	Title       string       `json:"title"`
	LogoURL     string       `json:"logo_url"`
	FaviconURL  string       `json:"favicon_url"`
	Links       []StatusLink `json:"links"`
	Footer      string       `json:"footer"`
	HidePowered bool         `json:"hide_powered"`
	HideConsole bool         `json:"hide_console"`

	Announcement     string   `json:"announcement"`
	AnnouncementTone string   `json:"announcement_tone"`
	Sections         []string `json:"sections"`
	UptimeDays       int      `json:"uptime_days"`
	NodeStyle        string   `json:"node_style"`
	RefreshS         int      `json:"refresh_s"`
	BarMode          string   `json:"bar_mode"` // service bars: "recent" checks (default) or "daily"
	// ServiceOrder places the services, as "g:<group id>" or "m:<monitor id>";
	// the rest follow in their usual order.
	ServiceOrder []string `json:"service_order"`

	CSS        string `json:"css"`
	HeaderHTML string `json:"header_html"`
	FooterHTML string `json:"footer_html"`
	JS         string `json:"js"`
}

type StatusLink struct {
	Label string `json:"label"`
	URL   string `json:"url"`
}

const groupColumns = `id, name, slug, description, domain, public, sort_order, theme, created_at, updated_at`

func scanGroup(row interface{ Scan(...any) error }) (*StatusGroup, error) {
	g := &StatusGroup{Agents: []string{}, Monitors: []int64{}}
	var public int
	var theme string
	err := row.Scan(&g.ID, &g.Name, &g.Slug, &g.Description, &g.Domain, &public, &g.SortOrder, &theme, &g.CreatedAt, &g.UpdatedAt)
	g.Public = public == 1
	_ = json.Unmarshal([]byte(theme), &g.Theme)
	return g, err
}

func (s *Store) loadMembers(ctx context.Context, groups []*StatusGroup) error {
	byID := make(map[int64]*StatusGroup, len(groups))
	for _, g := range groups {
		byID[g.ID] = g
	}
	rows, err := s.db.QueryContext(ctx, `SELECT group_id, agent_id FROM status_group_agents ORDER BY sort_order, rowid`)
	if err != nil {
		return err
	}
	for rows.Next() {
		var gid int64
		var aid string
		if err := rows.Scan(&gid, &aid); err != nil {
			rows.Close()
			return err
		}
		if g := byID[gid]; g != nil {
			g.Agents = append(g.Agents, aid)
		}
	}
	rows.Close()
	for _, q := range []struct {
		sql string
		add func(g *StatusGroup, id int64)
	}{
		{`SELECT group_id, monitor_id FROM status_group_monitors ORDER BY sort_order, rowid`,
			func(g *StatusGroup, id int64) { g.Monitors = append(g.Monitors, id) }},
		{`SELECT group_id, child_id FROM status_group_groups ORDER BY sort_order, rowid`,
			func(g *StatusGroup, id int64) { g.Groups = append(g.Groups, id) }},
	} {
		if err := s.loadIDs(ctx, q.sql, byID, q.add); err != nil {
			return err
		}
	}
	for _, g := range groups {
		if g.Groups == nil {
			g.Groups = []int64{}
		}
	}
	return nil
}

func (s *Store) loadIDs(ctx context.Context, query string, byID map[int64]*StatusGroup, add func(*StatusGroup, int64)) error {
	rows, err := s.db.QueryContext(ctx, query)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var gid, id int64
		if err := rows.Scan(&gid, &id); err != nil {
			return err
		}
		if g := byID[gid]; g != nil {
			add(g, id)
		}
	}
	return rows.Err()
}

func (s *Store) ListGroups(ctx context.Context) ([]*StatusGroup, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+groupColumns+` FROM status_groups ORDER BY sort_order, id`)
	if err != nil {
		return nil, err
	}
	out := []*StatusGroup{}
	for rows.Next() {
		g, err := scanGroup(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		out = append(out, g)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, s.loadMembers(ctx, out)
}

func (s *Store) groupWhere(ctx context.Context, where string, arg any) (*StatusGroup, error) {
	g, err := scanGroup(s.db.QueryRowContext(ctx, `SELECT `+groupColumns+` FROM status_groups WHERE `+where, arg))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return g, s.loadMembers(ctx, []*StatusGroup{g})
}

func (s *Store) GetGroup(ctx context.Context, id int64) (*StatusGroup, error) {
	return s.groupWhere(ctx, `id = ?`, id)
}

func (s *Store) GroupBySlug(ctx context.Context, slug string) (*StatusGroup, error) {
	return s.groupWhere(ctx, `slug = ?`, slug)
}

// GroupDomains maps every configured custom domain to its group slug.
func (s *Store) GroupDomains(ctx context.Context) (map[string]string, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT domain, slug FROM status_groups WHERE domain != '' AND public = 1`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var d, slug string
		if err := rows.Scan(&d, &slug); err != nil {
			return nil, err
		}
		out[d] = slug
	}
	return out, rows.Err()
}

// SaveGroup inserts (ID 0) or updates a group and replaces its members.
// Unknown agent or monitor IDs fail the foreign key check.
func (s *Store) SaveGroup(ctx context.Context, g *StatusGroup) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() {
		_ = tx.Rollback()
	}()
	now := nowMs()
	g.UpdatedAt = now
	theme, err := json.Marshal(g.Theme)
	if err != nil {
		return err
	}
	if g.ID == 0 {
		g.CreatedAt = now
		res, err := tx.ExecContext(ctx, `
			INSERT INTO status_groups (name, slug, description, domain, public, sort_order, theme, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			g.Name, g.Slug, g.Description, g.Domain, boolInt(g.Public), g.SortOrder, string(theme), now, now)
		if isUnique(err) {
			return ErrConflict
		}
		if err != nil {
			return err
		}
		g.ID, _ = res.LastInsertId()
	} else {
		res, err := tx.ExecContext(ctx, `
			UPDATE status_groups SET name = ?, slug = ?, description = ?, domain = ?, public = ?, sort_order = ?, theme = ?, updated_at = ?
			WHERE id = ?`,
			g.Name, g.Slug, g.Description, g.Domain, boolInt(g.Public), g.SortOrder, string(theme), now, g.ID)
		if isUnique(err) {
			return ErrConflict
		}
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
	}
	for _, q := range []string{`DELETE FROM status_group_agents WHERE group_id = ?`, `DELETE FROM status_group_monitors WHERE group_id = ?`,
		`DELETE FROM status_group_groups WHERE group_id = ?`} {
		if _, err := tx.ExecContext(ctx, q, g.ID); err != nil {
			return err
		}
	}
	for i, id := range g.Agents {
		if _, err := tx.ExecContext(ctx, `INSERT INTO status_group_agents (group_id, agent_id, sort_order) VALUES (?, ?, ?)`, g.ID, id, i); err != nil {
			return err
		}
	}
	for i, id := range g.Monitors {
		if _, err := tx.ExecContext(ctx, `INSERT INTO status_group_monitors (group_id, monitor_id, sort_order) VALUES (?, ?, ?)`, g.ID, id, i); err != nil {
			return err
		}
	}
	for i, id := range g.Groups {
		if _, err := tx.ExecContext(ctx, `INSERT INTO status_group_groups (group_id, child_id, sort_order) VALUES (?, ?, ?)`, g.ID, id, i); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) DeleteGroup(ctx context.Context, id int64) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM status_groups WHERE id = ?`, id)
	return err
}
