package store

// migrations are applied in order; never edit an existing entry.
var migrations = []string{
	`
CREATE TABLE users (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	username TEXT NOT NULL UNIQUE,
	password_hash TEXT NOT NULL,
	created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
	token_hash TEXT PRIMARY KEY,
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	expires_at INTEGER NOT NULL,
	created_at INTEGER NOT NULL
);

CREATE TABLE agents (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	group_name TEXT NOT NULL DEFAULT '',
	note TEXT NOT NULL DEFAULT '',
	public INTEGER NOT NULL DEFAULT 0,
	sort_order INTEGER NOT NULL DEFAULT 0,
	token_hash TEXT NOT NULL UNIQUE,
	host_info TEXT NOT NULL DEFAULT '{}',
	version TEXT NOT NULL DEFAULT '',
	endpoint TEXT NOT NULL DEFAULT '',
	remote_ip TEXT NOT NULL DEFAULT '',
	last_seq INTEGER NOT NULL DEFAULT 0,
	last_seen_at INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL
);

CREATE TABLE metrics_raw (
	agent_id TEXT NOT NULL,
	ts INTEGER NOT NULL,
	cpu REAL, load1 REAL,
	mem_used INTEGER, swap_used INTEGER, disk_used INTEGER,
	net_in INTEGER, net_out INTEGER, disk_read INTEGER, disk_write INTEGER,
	tcp INTEGER, udp INTEGER, procs INTEGER,
	PRIMARY KEY (agent_id, ts)
) WITHOUT ROWID;

CREATE TABLE metrics_1m (
	agent_id TEXT NOT NULL,
	ts INTEGER NOT NULL,
	cpu REAL, load1 REAL,
	mem_used INTEGER, swap_used INTEGER, disk_used INTEGER,
	net_in INTEGER, net_out INTEGER, disk_read INTEGER, disk_write INTEGER,
	tcp INTEGER, udp INTEGER, procs INTEGER,
	PRIMARY KEY (agent_id, ts)
) WITHOUT ROWID;

CREATE TABLE monitors (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	name TEXT NOT NULL,
	type TEXT NOT NULL,
	spec TEXT NOT NULL DEFAULT '{}',
	executor TEXT NOT NULL DEFAULT 'server',
	interval_s INTEGER NOT NULL DEFAULT 60,
	timeout_s INTEGER NOT NULL DEFAULT 10,
	retries INTEGER NOT NULL DEFAULT 1,
	enabled INTEGER NOT NULL DEFAULT 1,
	public INTEGER NOT NULL DEFAULT 0,
	push_token TEXT NOT NULL DEFAULT '',
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);

CREATE TABLE monitor_results (
	monitor_id INTEGER NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
	ts INTEGER NOT NULL,
	ok INTEGER NOT NULL,
	latency_ms INTEGER NOT NULL DEFAULT 0,
	status_code INTEGER NOT NULL DEFAULT 0,
	cert_expire INTEGER NOT NULL DEFAULT 0,
	error TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_monitor_results ON monitor_results (monitor_id, ts);

CREATE TABLE channels (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	name TEXT NOT NULL,
	type TEXT NOT NULL,
	config TEXT NOT NULL DEFAULT '{}',
	enabled INTEGER NOT NULL DEFAULT 1,
	created_at INTEGER NOT NULL
);

CREATE TABLE alert_rules (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	name TEXT NOT NULL,
	kind TEXT NOT NULL,
	target TEXT NOT NULL DEFAULT '',
	threshold REAL NOT NULL DEFAULT 0,
	duration_s INTEGER NOT NULL DEFAULT 60,
	channel_ids TEXT NOT NULL DEFAULT '[]',
	enabled INTEGER NOT NULL DEFAULT 1,
	created_at INTEGER NOT NULL
);

CREATE TABLE alert_events (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	rule_id INTEGER NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
	target TEXT NOT NULL,
	target_name TEXT NOT NULL DEFAULT '',
	state TEXT NOT NULL,
	message TEXT NOT NULL DEFAULT '',
	value REAL NOT NULL DEFAULT 0,
	started_at INTEGER NOT NULL,
	resolved_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_alert_events_started ON alert_events (started_at);

CREATE TABLE notifications (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
	title TEXT NOT NULL,
	body TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'pending',
	attempts INTEGER NOT NULL DEFAULT 0,
	next_at INTEGER NOT NULL,
	last_error TEXT NOT NULL DEFAULT '',
	created_at INTEGER NOT NULL
);
CREATE INDEX idx_notifications_pending ON notifications (status, next_at);
`,
	`
CREATE TABLE user_prefs (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	key TEXT NOT NULL,
	value TEXT NOT NULL,
	updated_at INTEGER NOT NULL,
	PRIMARY KEY (user_id, key)
);
`,
	`
CREATE TABLE api_keys (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	name TEXT NOT NULL,
	prefix TEXT NOT NULL,
	key_hash TEXT NOT NULL UNIQUE,
	expires_at INTEGER NOT NULL DEFAULT 0,
	last_used_at INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL
);

CREATE TABLE status_groups (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	name TEXT NOT NULL,
	slug TEXT NOT NULL UNIQUE,
	description TEXT NOT NULL DEFAULT '',
	domain TEXT NOT NULL DEFAULT '',
	public INTEGER NOT NULL DEFAULT 1,
	sort_order INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_status_groups_domain ON status_groups (domain) WHERE domain != '';

CREATE TABLE status_group_agents (
	group_id INTEGER NOT NULL REFERENCES status_groups(id) ON DELETE CASCADE,
	agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
	sort_order INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (group_id, agent_id)
);

CREATE TABLE status_group_monitors (
	group_id INTEGER NOT NULL REFERENCES status_groups(id) ON DELETE CASCADE,
	monitor_id INTEGER NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
	sort_order INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (group_id, monitor_id)
);
`,
	`
CREATE TABLE settings (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL,
	updated_at INTEGER NOT NULL
);

CREATE TABLE file_watches (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	name TEXT NOT NULL,
	agents TEXT NOT NULL DEFAULT '[]',
	path TEXT NOT NULL,
	patterns TEXT NOT NULL DEFAULT '[]',
	max_depth INTEGER NOT NULL DEFAULT 0,
	min_age_s INTEGER NOT NULL DEFAULT 0,
	interval_s INTEGER NOT NULL DEFAULT 300,
	timeout_s INTEGER NOT NULL DEFAULT 30,
	limits TEXT NOT NULL DEFAULT '{}',
	enabled INTEGER NOT NULL DEFAULT 1,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);

CREATE TABLE file_results (
	watch_id INTEGER NOT NULL REFERENCES file_watches(id) ON DELETE CASCADE,
	agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
	ts INTEGER NOT NULL,
	ok INTEGER NOT NULL,
	total_bytes INTEGER NOT NULL DEFAULT 0,
	file_count INTEGER NOT NULL DEFAULT 0,
	dir_count INTEGER NOT NULL DEFAULT 0,
	largest_bytes INTEGER NOT NULL DEFAULT 0,
	truncated INTEGER NOT NULL DEFAULT 0,
	error TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_file_results ON file_results (watch_id, agent_id, ts);
CREATE INDEX idx_file_results_ts ON file_results (ts);

CREATE TABLE process_whitelist (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	agent_id TEXT NOT NULL DEFAULT '',
	pattern TEXT NOT NULL,
	user TEXT NOT NULL DEFAULT '',
	note TEXT NOT NULL DEFAULT '',
	source TEXT NOT NULL DEFAULT 'manual',
	created_at INTEGER NOT NULL
);
CREATE INDEX idx_process_whitelist ON process_whitelist (agent_id);

CREATE TABLE process_baselines (
	agent_id TEXT PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
	created_at INTEGER NOT NULL
);

CREATE TABLE process_events (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
	kind TEXT NOT NULL,
	key TEXT NOT NULL,
	name TEXT NOT NULL DEFAULT '',
	exe TEXT NOT NULL DEFAULT '',
	user TEXT NOT NULL DEFAULT '',
	pid INTEGER NOT NULL DEFAULT 0,
	parent TEXT NOT NULL DEFAULT '',
	cmdline TEXT NOT NULL DEFAULT '',
	value REAL NOT NULL DEFAULT 0,
	first_seen INTEGER NOT NULL,
	last_seen INTEGER NOT NULL,
	active INTEGER NOT NULL DEFAULT 1,
	handled_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_process_events_open ON process_events (agent_id, active, handled_at);
CREATE INDEX idx_process_events_seen ON process_events (last_seen);
`,
	`
-- accounts created before roles existed all had full access
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'viewer';
UPDATE users SET role = 'admin';

ALTER TABLE status_groups ADD COLUMN theme TEXT NOT NULL DEFAULT '{}';
`,
	`
-- a rule without channels used to notify every channel; it now notifies
-- none, so existing rules keep the channels they were reaching
UPDATE alert_rules
SET channel_ids = (SELECT COALESCE(json_group_array(id), '[]') FROM (SELECT id FROM channels ORDER BY id))
WHERE channel_ids IN ('', '[]', 'null');
`,
	`
-- id is the SHA-256 of the plugin package
CREATE TABLE plugins (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL UNIQUE,
	title TEXT NOT NULL,
	version TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	author TEXT NOT NULL DEFAULT '',
	homepage TEXT NOT NULL DEFAULT '',
	mode TEXT NOT NULL,
	interval_s INTEGER NOT NULL,
	has_page INTEGER NOT NULL DEFAULT 0,
	size INTEGER NOT NULL,
	source TEXT NOT NULL DEFAULT '',
	enabled INTEGER NOT NULL DEFAULT 0,
	all_agents INTEGER NOT NULL DEFAULT 0,
	agents TEXT NOT NULL DEFAULT '[]',
	config TEXT NOT NULL DEFAULT '',
	installed_at INTEGER NOT NULL
);

CREATE TABLE plugin_states (
	plugin_id TEXT NOT NULL REFERENCES plugins(id) ON DELETE CASCADE,
	agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
	state TEXT NOT NULL,
	error TEXT NOT NULL DEFAULT '',
	updated_at INTEGER NOT NULL,
	PRIMARY KEY (plugin_id, agent_id)
);

CREATE TABLE plugin_reports (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	plugin_id TEXT NOT NULL REFERENCES plugins(id) ON DELETE CASCADE,
	agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
	ts INTEGER NOT NULL,
	ok INTEGER NOT NULL,
	data TEXT NOT NULL DEFAULT '',
	error TEXT NOT NULL DEFAULT '',
	duration_ms INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_plugin_reports ON plugin_reports (plugin_id, agent_id, id);
CREATE INDEX idx_plugin_reports_ts ON plugin_reports (ts);
`,
	`
-- permissions and granted are no longer used: a plugin page reads the
-- same panel data whatever it declares
ALTER TABLE plugins ADD COLUMN permissions TEXT NOT NULL DEFAULT '[]';
ALTER TABLE plugins ADD COLUMN granted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE plugins ADD COLUMN panel_only INTEGER NOT NULL DEFAULT 0;
`,
	`
-- official signature of the package from the plugin index, base64
ALTER TABLE plugins ADD COLUMN signature TEXT NOT NULL DEFAULT '';
`,
	`
-- ISO 3166-1 country code set by hand; '' means detect from the IP
ALTER TABLE agents ADD COLUMN region TEXT NOT NULL DEFAULT '';
`,
	`
-- name globs and absolute paths a file watch skips
ALTER TABLE file_watches ADD COLUMN exclude TEXT NOT NULL DEFAULT '[]';

-- groups shown inside another group's status page, one level deep
CREATE TABLE status_group_groups (
	group_id INTEGER NOT NULL REFERENCES status_groups(id) ON DELETE CASCADE,
	child_id INTEGER NOT NULL REFERENCES status_groups(id) ON DELETE CASCADE,
	sort_order INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (group_id, child_id)
);
CREATE INDEX idx_status_group_groups_child ON status_group_groups (child_id);
`,
}
