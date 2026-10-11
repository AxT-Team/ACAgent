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
}
