export interface User {
  id: number;
  username: string;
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

export type AlertKind = "offline" | "cpu" | "mem" | "disk" | "load" | "monitor_down" | "cert_expiry";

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
  type: "telegram" | "email";
  config: Record<string, string>;
  enabled: boolean;
}

export interface Overview {
  agents_total: number;
  agents_online: number;
  monitors_total: number;
  monitors_up: number;
  monitors_down: number;
  alerts_firing: number;
  net_in: number;
  net_out: number;
  server_time: number;
  recent_events: AlertEvent[];
}

export interface PublicStatus {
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
    name: string;
    type: string;
    state: string;
    uptime_24h: number;
    recent: boolean[];
    days: DayUptime[];
  }[];
  days: DayUptime[];
  server_time: number;
}

export interface DayUptime {
  day: number;
  total: number;
  ok: number;
}
