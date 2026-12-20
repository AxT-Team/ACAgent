export type Role = "admin" | "viewer";

export interface User {
  id: number;
  username: string;
  role: Role;
  created_at?: number;
  last_login_at?: number;
  sessions?: number;
}

export interface HostInfo {
  hostname: string;
  os: string;
  platform: string;
  kernel: string;
  arch: string;
  virtualization: string;
  cpu_model: string;
  cpu_cores: number;
  mem_total: number;
  swap_total: number;
  disk_total: number;
  boot_time: number;
  features?: AgentFeatures;
}

// AgentFeatures are the deep monitoring items enabled in the agent's own
// config file; the panel cannot change them.
export interface AgentFeatures {
  files: boolean;
  file_roots: string[] | null;
  processes: boolean;
  process_cmdline: boolean;
  plugins?: boolean;
}

export interface Latest {
  ts: number;
  cpu: number;
  load1: number;
  load5: number;
  load15: number;
  mem_used: number;
  swap_used: number;
  disk_used: number;
  disks: { mountpoint: string; used: number; total: number }[];
  net_in: number;
  net_out: number;
  net_in_total: number;
  net_out_total: number;
  disk_read: number;
  disk_write: number;
  tcp: number;
  udp: number;
  procs: number;
  uptime: number;
  temps: { sensor: string; celsius: number }[];
}

export interface AgentState {
  id: string;
  online: boolean;
  connected_at: number;
  last_seen: number;
  endpoint: string;
  rtt_ms: number;
  latest: Latest | null;
}

export interface Agent {
  id: string;
  name: string;
  group: string;
  // country code set by hand; "" means detected from remote_ip (country)
  region: string;
  country: string;
  note: string;
  public: boolean;
  sort_order: number;
  host_info: HostInfo;
  version: string;
  endpoint: string;
  remote_ip: string;
  last_seen_at: number;
  created_at: number;
  state: AgentState;
}

export interface AgentCredentials {
  agent: Agent;
  token: string;
  config: string;
  install: string;
  install_windows: string;
  base: string;
  endpoint: string;
}

export interface MetricPoint {
  ts: number;
  cpu: number;
  load1: number;
  mem_used: number;
  swap_used: number;
  disk_used: number;
  net_in: number;
  net_out: number;
  disk_read: number;
  disk_write: number;
  tcp: number;
  udp: number;
  procs: number;
}

export type MonitorType = "http" | "tcp" | "icmp" | "dns" | "tls" | "push";

export interface MonitorSpec {
  url?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  keyword?: string;
  keyword_invert?: boolean;
  ignore_tls_error?: boolean;
  follow_redirects?: boolean;
  expect_status_min?: number;
  expect_status_max?: number;
  host?: string;
  port?: number;
  count?: number;
  name?: string;
  record_type?: string;
  resolver?: string;
  expect?: string;
  sni?: string;
  warn_days?: number;
}

export interface MonitorResult {
  monitor_id: number;
  ts: number;
  ok: boolean;
  latency_ms: number;
  status_code: number;
  cert_expire: number;
  error: string;
}

export interface MonitorStatus {
  monitor_id: number;
  state: "up" | "down" | "pending" | "";
  since: number;
  failures: number;
  last: MonitorResult | null;
}

export interface Monitor {
  id: number;
  name: string;
  type: MonitorType;
  spec: MonitorSpec;
  executor: string;
  interval_s: number;
  timeout_s: number;
  retries: number;
  enabled: boolean;
  public: boolean;
  push_token?: string;
  status: MonitorStatus;
  uptime_24h: number;
  uptime_7d: number;
  recent: MonitorResult[];
}

export type AlertKind =
  | "offline"
  | "cpu"
  | "mem"
  | "disk"
  | "load"
  | "monitor_down"
  | "cert_expiry"
  | "file_breach"
  | "process_suspicious"
  | "process_usage";

export interface AlertRule {
  id: number;
  name: string;
  kind: AlertKind;
  target: string;
  threshold: number;
  duration_s: number;
  channel_ids: number[];
  enabled: boolean;
}

export interface AlertEvent {
  id: number;
  rule_id: number;
  rule_name: string;
  kind: AlertKind;
  target: string;
  target_name: string;
  state: "firing" | "resolved";
  message: string;
  value: number;
  started_at: number;
  resolved_at: number;
}

export interface Channel {
  id: number;
  name: string;
  type: string;
  config: Record<string, string>;
  enabled: boolean;
}

// ChannelKind describes a channel type served by /api/channel-types; the
// channel form is rendered from its fields.
export interface ChannelField {
  key: string;
  label: string;
  type: "text" | "secret" | "number" | "select" | "textarea";
  required?: boolean;
  placeholder?: string;
  hint?: string;
  default?: string;
  options?: { value: string; label: string }[];
  full?: boolean;
  secret?: boolean;
}

export interface ChannelKind {
  type: string;
  label: string;
  description: string;
  icon: string;
  summary: string;
  fields: ChannelField[];
}

export interface Overview {
  agents_total: number;
  agents_online: number;
  monitors_total: number;
  monitors_up: number;
  monitors_down: number;
  alerts_firing: number;
  files_total?: number;
  files_breach?: number;
  process_alerts?: number;
  net_in: number;
  net_out: number;
  server_time: number;
  recent_events: AlertEvent[];
}

export interface PublicStatus {
  group?: { name: string; slug: string; description: string };
  theme?: StatusTheme;
  agents: {
    name: string;
    group: string;
    online: boolean;
    cpu: number;
    mem_pct: number;
    disk_pct: number;
    net_in: number;
    net_out: number;
    uptime: number;
    platform: string;
  }[];
  monitors: {
    id?: number; // console previews only
    name: string;
    type: string;
    state: string;
    uptime_24h: number;
    recent: boolean[];
    checks?: { ts: number; ok: boolean }[]; // oldest first
    days: DayUptime[];
  }[];
  days: DayUptime[];
  // default page only: public groups and the positions of their monitors
  service_groups?: { id?: number; name: string; monitors: number[] }[];
  server_time: number;
}

// LatencyData is a bucketed latency history from /api/monitors/{id}/latency
// or /api/groups/{id}/latency; every array lines up with times.
export interface LatencyData {
  step: number;
  times: number[];
  series: {
    id: number;
    name: string;
    type: string;
    avg: (number | null)[];
    min: (number | null)[];
    max: (number | null)[];
    checks: number[];
    failed: number[];
  }[];
}

export interface DayUptime {
  day: number;
  total: number;
  ok: number;
}

export interface StatusGroup {
  id: number;
  name: string;
  slug: string;
  description: string;
  domain: string;
  public: boolean;
  sort_order: number;
  agents: string[];
  monitors: number[];
  // groups folded into this group's status page, one level deep
  groups?: number[];
  theme: StatusTheme;
  created_at: number;
  updated_at: number;
}

export type StatusSection = "summary" | "uptime" | "services" | "nodes";

// StatusTheme customizes a public status page; every field is optional.
export interface StatusTheme {
  preset?: string;
  mode?: "" | "auto" | "light" | "dark";
  mode_toggle?: boolean;
  accent?: string;
  radius?: "" | "sharp" | "normal" | "round";
  font?: "" | "sans" | "system" | "serif" | "mono";
  width?: "" | "narrow" | "normal" | "wide";
  background?: "" | "plain" | "gradient" | "grid" | "dots";
  title?: string;
  logo_url?: string;
  favicon_url?: string;
  links?: { label: string; url: string }[] | null;
  footer?: string;
  hide_powered?: boolean;
  hide_console?: boolean;
  announcement?: string;
  announcement_tone?: "" | "info" | "success" | "warning" | "danger";
  sections?: StatusSection[] | null;
  uptime_days?: number;
  node_style?: "" | "detail" | "compact";
  refresh_s?: number;
  bar_mode?: "" | "recent" | "daily";
  // "g:<group id>" or "m:<monitor id>", top to bottom
  service_order?: string[] | null;
  css?: string;
  header_html?: string;
  footer_html?: string;
  js?: string;
}

export interface ApiKey {
  id: number;
  user_id: number;
  username: string;
  name: string;
  prefix: string;
  expires_at: number;
  last_used_at: number;
  created_at: number;
}

export interface CreatedApiKey {
  key: string;
  api_key: ApiKey;
}

// null disables a limit; 0 means "anything at all"
export interface FileLimits {
  total_bytes: number | null;
  file_count: number | null;
  largest_bytes: number | null;
  growth_bytes: number | null;
}

export interface FileResult {
  watch_id: number;
  agent_id: string;
  ts: number;
  ok: boolean;
  total_bytes: number;
  file_count: number;
  dir_count: number;
  largest_bytes: number;
  truncated: boolean;
  error: string;
}

export type FileState = "ok" | "breach" | "error" | "pending";

export interface FileStatus {
  watch_id: number;
  agent_id: string;
  state: FileState;
  since: number;
  last: FileResult | null;
  top: { path: string; size: number; mtime: number }[];
  denied: number;
  duration_ms: number;
  growth: number | null;
  breaches: string[];
}

export interface FileTarget extends FileStatus {
  agent_name: string;
  online: boolean;
  features: AgentFeatures;
}

export interface FileWatch {
  id: number;
  name: string;
  agents: string[];
  path: string;
  patterns: string[];
  exclude?: string[];
  max_depth: number;
  min_age_s: number;
  interval_s: number;
  timeout_s: number;
  limits: FileLimits;
  enabled: boolean;
  created_at: number;
  updated_at: number;
  targets: FileTarget[];
}

export interface ProcessConfig {
  enabled: boolean;
  agents: string[];
  interval_s: number;
  auto_baseline: boolean;
  detect_new: boolean;
  detect_temp: boolean;
  detect_deleted: boolean;
  temp_dirs: string[];
  cpu_percent: number;
  mem_percent: number;
  sustain: number;
}

export type ProcessFlag = "new" | "temp_exec" | "deleted_exe" | "high_cpu" | "high_mem";

export interface ProcessGroup {
  key: string;
  name: string;
  exe: string;
  exe_deleted: boolean;
  user: string;
  count: number;
  cpu: number;
  rss: number;
  mem_pct: number;
  pid: number;
  ppid: number;
  parent: string;
  start: number;
  cmdline: string;
  allowed: boolean;
  flags: ProcessFlag[];
}

export interface ProcessSnapshot {
  agent_id: string;
  ts: number;
  total: number;
  truncated: boolean;
  groups: ProcessGroup[];
}

export interface ProcessHost {
  agent_id: string;
  agent_name: string;
  online: boolean;
  features: AgentFeatures;
  covered: boolean;
  last_report: number;
  total: number;
  groups: number;
  baseline_at: number;
  rules: number;
  suspicious: number;
  high_usage: number;
}

export interface ProcessRule {
  id: number;
  agent_id: string;
  pattern: string;
  user: string;
  note: string;
  source: "manual" | "snapshot";
  created_at: number;
}

export interface ProcessEvent {
  id: number;
  agent_id: string;
  kind: ProcessFlag;
  key: string;
  name: string;
  exe: string;
  user: string;
  pid: number;
  parent: string;
  cmdline: string;
  value: number;
  first_seen: number;
  last_seen: number;
  active: boolean;
  handled_at: number;
}

export type PluginHostState = "pending" | "disabled" | "rejected" | "downloading" | "untrusted" | "running" | "error";

export interface PluginReport {
  plugin_id: string;
  agent_id: string;
  ts: number;
  ok: boolean;
  data: unknown;
  error: string;
  duration_ms: number;
}

export interface PluginTarget {
  agent_id: string;
  agent_name: string;
  online: boolean;
  plugins_enabled: boolean;
  state: PluginHostState;
  error: string;
  updated_at: number;
  report: PluginReport | null;
}

// Plugin is an installed plugin. id is the sha256 of its package.
export interface Plugin {
  id: string;
  name: string;
  title: string;
  version: string;
  description: string;
  author: string;
  homepage: string;
  mode: "interval" | "daemon";
  interval_s: number;
  has_page: boolean;
  size: number;
  source: string;
  enabled: boolean;
  all_agents: boolean;
  agents: string[];
  config: string;
  installed_at: number;
  // nothing to run on hosts, only a page
  panel_only: boolean;
  // where the page is served, "" without one
  page_url: string;
  // signed by AxT-Team, checked by the server
  official: boolean;
  // a Lucide icon name from plugin.json
  icon?: string;
  // the form for config; null means config is edited as JSON. Secret
  // values in config are masks (SECRET_MASK + "@" + path).
  config_schema: ConfigSchema | null;
  targets: PluginTarget[];
}

// ConfigText is one string, or one per language ("" for any language).
export type ConfigText = Record<string, string>;

export type ConfigFieldType =
  "string" | "text" | "secret" | "number" | "integer" | "boolean" | "select" | "string_list" | "list";

export interface ConfigField {
  key: string;
  type: ConfigFieldType;
  label?: ConfigText;
  help?: ConfigText;
  placeholder?: ConfigText;
  required?: boolean;
  default?: unknown;
  min?: number;
  max?: number;
  options?: { value: string; label?: ConfigText }[];
  fields?: ConfigField[];
  max_items?: number;
}

export interface ConfigSchema {
  fields: ConfigField[];
}

export interface PluginIndexEntry {
  name: string;
  title: string;
  version: string;
  description: string;
  author: string;
  homepage: string;
  url: string;
  sha256: string;
  size: number;
  // signed by AxT-Team, checked by the server
  official: boolean;
  icon?: string;
}

export interface PluginStore {
  index_url: string;
  plugins: PluginIndexEntry[];
  error: string;
}

export interface About {
  version: string;
  go_version: string;
  os: string;
  arch: string;
  started_at: number;
  notify_lang: "zh-CN" | "en-US";
}

// retention in hours
export interface Retention {
  raw: number;
  minute: number;
  results: number;
  files: number;
  events: number;
}

export interface DatabaseInfo {
  stats: {
    size: number;
    wal_size: number;
    free_size: number;
    tables: { name: string; rows: number; oldest: number }[];
    last_prune: number;
    last_compact: number;
  };
  retention: Retention;
  retention_config: Retention;
  retention_custom: boolean;
}
