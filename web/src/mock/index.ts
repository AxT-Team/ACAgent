// In-memory mock backend for UI work. Enabled only by `VITE_MOCK=1` on the
// dev server; it is tree-shaken out of production builds.
import pluginSdkJs from "../../../internal/server/api/plugin-sdk.js?raw";
import pluginUICss from "../../../internal/server/api/plugin-ui.css?raw";
import { ApiError } from "../api/client";
import { regionCode } from "../components/ui/Flag";
import { lang } from "../i18n";
import { orderServices, serviceItems } from "../lib/statusTheme";
import { NOT_HANDLED, deepCounts, deepRoute } from "./deep";
import { toEnglish } from "./en";
import { channelKinds, getDefaultTheme, groupThemes, setDefaultTheme } from "./extras";
import type { ConfigSchema } from "../api/types";
import type {
  Agent,
  ApiKey,
  AgentCredentials,
  AgentState,
  AlertEvent,
  AlertRule,
  Channel,
  DayUptime,
  HostInfo,
  LatencyData,
  Latest,
  MetricPoint,
  Monitor,
  MonitorResult,
  MonitorStatus,
  Overview,
  PublicStatus,
  StatusGroup,
  StatusTheme,
  User,
  Plugin,
  PluginHostState,
  PluginIndexEntry,
  PluginTarget,
  DatabaseInfo,
  Retention,
} from "../api/types";

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const DAY = 86_400_000;
const now = () => Date.now();

// Small deterministic PRNG so every reload shows the same fleet.
let seed = 42;
function rand() {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
}
const between = (a: number, b: number) => a + (b - a) * rand();
const jitter = (v: number, amount: number, min = 0, max = Infinity) =>
  Math.min(max, Math.max(min, v + (Math.random() - 0.5) * 2 * amount));

interface HostSeed {
  name: string;
  group: string;
  os: string;
  platform: string;
  kernel?: string;
  arch: string;
  virt: string;
  cpuModel: string;
  cores: number;
  memGB: number;
  diskGB: number;
  cpu: number;
  mem: number;
  disk: number;
  net: number;
  online: boolean;
  ip: string;
}

const hostSeeds: HostSeed[] = [
  {
    name: "hk-edge-01",
    group: "香港",
    os: "linux",
    platform: "Debian 12",
    arch: "amd64",
    virt: "kvm",
    cpuModel: "AMD EPYC 7B13",
    cores: 4,
    memGB: 8,
    diskGB: 80,
    cpu: 18,
    mem: 0.46,
    disk: 0.38,
    net: 6 * MB,
    online: true,
    ip: "103.152.20.11",
  },
  {
    name: "hk-edge-02",
    group: "香港",
    os: "linux",
    platform: "CentOS Stream 9",
    arch: "amd64",
    virt: "kvm",
    cpuModel: "AMD EPYC 7B13",
    cores: 4,
    memGB: 8,
    diskGB: 80,
    cpu: 27,
    mem: 0.58,
    disk: 0.41,
    net: 9 * MB,
    online: true,
    ip: "103.152.20.12",
  },
  {
    name: "tokyo-app-01",
    group: "东京",
    os: "linux",
    platform: "Ubuntu 24.04",
    arch: "amd64",
    virt: "kvm",
    cpuModel: "Intel Xeon Platinum 8375C",
    cores: 8,
    memGB: 16,
    diskGB: 160,
    cpu: 64,
    mem: 0.72,
    disk: 0.55,
    net: 14 * MB,
    online: true,
    ip: "45.76.198.3",
  },
  {
    name: "tokyo-db-01",
    group: "东京",
    os: "linux",
    platform: "Ubuntu 24.04",
    arch: "amd64",
    virt: "kvm",
    cpuModel: "Intel Xeon Platinum 8375C",
    cores: 16,
    memGB: 64,
    diskGB: 1000,
    cpu: 41,
    mem: 0.81,
    disk: 0.87,
    net: 4 * MB,
    online: true,
    ip: "45.76.198.9",
  },
  {
    name: "sg-proxy-01",
    group: "新加坡",
    os: "linux",
    platform: "Alpine 3.21",
    arch: "arm64",
    virt: "kvm",
    cpuModel: "Ampere Altra",
    cores: 2,
    memGB: 2,
    diskGB: 40,
    cpu: 9,
    mem: 0.33,
    disk: 0.22,
    net: 22 * MB,
    online: true,
    ip: "139.180.130.40",
  },
  {
    name: "fra-backup-01",
    group: "法兰克福",
    os: "linux",
    platform: "Proxmox VE 8.3",
    arch: "amd64",
    virt: "none",
    cpuModel: "AMD Ryzen 9 5950X",
    cores: 16,
    memGB: 128,
    diskGB: 8000,
    cpu: 6,
    mem: 0.21,
    disk: 0.64,
    net: 1.5 * MB,
    online: true,
    ip: "88.198.51.7",
  },
  {
    name: "la-media-01",
    group: "洛杉矶",
    os: "linux",
    platform: "Rocky Linux 9",
    arch: "amd64",
    virt: "kvm",
    cpuModel: "Intel Xeon E5-2680 v4",
    cores: 8,
    memGB: 32,
    diskGB: 500,
    cpu: 92,
    mem: 0.9,
    disk: 0.73,
    net: 48 * MB,
    online: true,
    ip: "23.94.41.120",
  },
  {
    name: "win-build-01",
    group: "香港",
    os: "windows",
    platform: "Microsoft Windows Server 2022 Datacenter",
    kernel: "10.0.20348.2849",
    arch: "amd64",
    virt: "hyperv",
    cpuModel: "Intel Xeon Gold 6338",
    cores: 8,
    memGB: 32,
    diskGB: 512,
    cpu: 36,
    mem: 0.63,
    disk: 0.48,
    net: 3 * MB,
    online: true,
    ip: "103.152.20.31",
  },
  {
    name: "mac-ci-01",
    group: "硅谷",
    os: "darwin",
    platform: "macOS 15.1 Sequoia",
    kernel: "24.1.0",
    arch: "arm64",
    virt: "none",
    cpuModel: "Apple M2 Pro",
    cores: 12,
    memGB: 32,
    diskGB: 1000,
    cpu: 24,
    mem: 0.56,
    disk: 0.31,
    net: 2 * MB,
    online: true,
    ip: "66.42.70.15",
  },
  {
    name: "sh-office-nas",
    group: "上海",
    os: "linux",
    platform: "Arch Linux",
    arch: "amd64",
    virt: "none",
    cpuModel: "Intel N100",
    cores: 4,
    memGB: 16,
    diskGB: 12000,
    cpu: 0,
    mem: 0,
    disk: 0.58,
    net: 0,
    online: false,
    ip: "116.228.4.18",
  },
];

interface MockAgent {
  agent: Agent;
  seed: HostSeed;
}

function makeLatest(s: HostSeed, prev?: Latest): Latest {
  const memTotal = s.memGB * GB;
  const diskTotal = s.diskGB * GB;
  const cpu = prev ? jitter(prev.cpu, 6, 1, 100) : s.cpu;
  const netIn = prev ? jitter(prev.net_in, s.net * 0.25, 0) : s.net;
  const netOut = prev ? jitter(prev.net_out, s.net * 0.2, 0) : s.net * 0.6;
  const diskUsed = Math.round(diskTotal * s.disk);
  const root = Math.min(diskTotal, 40 * GB);
  return {
    ts: now(),
    cpu,
    load1: (cpu / 100) * s.cores * between(0.8, 1.2),
    load5: (s.cpu / 100) * s.cores,
    load15: (s.cpu / 100) * s.cores * 0.9,
    mem_used: prev ? jitter(prev.mem_used, memTotal * 0.01, 0, memTotal) : memTotal * s.mem,
    swap_used: s.mem > 0.8 ? 0.4 * GB : 0,
    disk_used: diskUsed,
    disks:
      diskTotal > root
        ? [
            { mountpoint: s.os === "windows" ? "C:" : "/", used: Math.round(root * 0.42), total: root },
            {
              mountpoint: s.os === "windows" ? "D:" : "/data",
              used: diskUsed - Math.round(root * 0.42),
              total: diskTotal - root,
            },
          ]
        : [{ mountpoint: "/", used: diskUsed, total: diskTotal }],
    net_in: Math.round(netIn),
    net_out: Math.round(netOut),
    net_in_total: (prev?.net_in_total ?? s.net * 86400 * 9) + netIn,
    net_out_total: (prev?.net_out_total ?? s.net * 86400 * 5) + netOut,
    disk_read: Math.round(between(0, 12) * MB),
    disk_write: Math.round(between(0, 6) * MB),
    tcp: Math.round(between(40, 900)),
    udp: Math.round(between(4, 60)),
    procs: Math.round(between(90, 320)),
    uptime: (prev?.uptime ?? Math.round(between(2, 120) * 86400)) + (prev ? 2 : 0),
    temps: s.virt === "none" ? [{ sensor: "coretemp", celsius: jitter(48 + cpu / 4, 1.5) }] : [],
  };
}

function makeAgent(s: HostSeed, i: number): MockAgent {
  const id = `ag_${(i + 1).toString().padStart(2, "0")}${s.name.replace(/[^a-z]/g, "").slice(0, 6)}`;
  const latest = s.online ? makeLatest(s) : null;
  const info: HostInfo = {
    hostname: s.name,
    os: s.os,
    platform: s.platform,
    kernel: s.kernel ?? (s.platform.startsWith("Alpine") ? "6.6.58-0-virt" : "6.1.0-28-amd64"),
    arch: s.arch,
    virtualization: s.virt,
    cpu_model: s.cpuModel,
    cpu_cores: s.cores,
    mem_total: s.memGB * GB,
    swap_total: 2 * GB,
    disk_total: s.diskGB * GB,
    boot_time: Math.floor((now() - (latest?.uptime ?? 30 * 86400) * 1000) / 1000),
    // deep monitoring is opt-in on each host; enable it on most Linux hosts
    features: {
      files: s.os === "linux" && i % 4 !== 3,
      file_roots: s.os === "linux" && i % 4 !== 3 ? ["/var/log", "/var/cache"] : null,
      processes: s.os === "linux" && i % 5 !== 4,
      process_cmdline: i % 2 === 0,
      plugins: s.os === "linux" && i % 3 !== 2,
    },
  };
  const lastSeen = s.online ? now() : now() - 3 * 3600_000;
  const state: AgentState = {
    id,
    online: s.online,
    connected_at: now() - between(1, 48) * 3600_000,
    last_seen: lastSeen,
    endpoint: i % 3 === 0 ? "wss://probe-direct.example.com/agent/ws" : "wss://probe.example.com/agent/ws",
    rtt_ms: Math.round(between(8, 180)),
    latest,
  };
  return {
    seed: s,
    agent: {
      id,
      name: s.name,
      group: s.group,
      region: "",
      country: regionCode(s.group) ?? "",
      note: "",
      public: i < 6,
      sort_order: i,
      host_info: info,
      version: "0.1.0",
      endpoint: state.endpoint,
      remote_ip: s.ip,
      last_seen_at: lastSeen,
      created_at: now() - between(10, 200) * DAY,
      state,
    },
  };
}

const agents: MockAgent[] = hostSeeds.map(makeAgent);

interface MonitorSeed {
  name: string;
  type: Monitor["type"];
  spec: Monitor["spec"];
  interval: number;
  okRate: number;
  latency: number;
  down?: boolean;
  executor?: number;
}

const monitorSeeds: MonitorSeed[] = [
  {
    name: "官网",
    type: "http",
    spec: { url: "https://www.example.com", method: "GET", expect_status_min: 200, expect_status_max: 299 },
    interval: 60,
    okRate: 1,
    latency: 120,
  },
  {
    name: "API 网关",
    type: "http",
    spec: { url: "https://api.example.com/healthz", method: "GET", keyword: "ok" },
    interval: 30,
    okRate: 0.998,
    latency: 85,
  },
  {
    name: "控制台",
    type: "http",
    spec: { url: "https://console.example.com", method: "GET" },
    interval: 60,
    okRate: 0.995,
    latency: 210,
  },
  {
    name: "支付回调",
    type: "http",
    spec: { url: "https://pay.example.com/notify/ping", method: "GET" },
    interval: 60,
    okRate: 0.9,
    latency: 640,
    down: true,
  },
  {
    name: "PostgreSQL 主库",
    type: "tcp",
    spec: { host: "10.0.1.20", port: 5432 },
    interval: 30,
    okRate: 1,
    latency: 2,
    executor: 3,
  },
  {
    name: "Redis",
    type: "tcp",
    spec: { host: "10.0.1.21", port: 6379 },
    interval: 30,
    okRate: 1,
    latency: 1,
    executor: 3,
  },
  {
    name: "香港出口",
    type: "icmp",
    spec: { host: "103.152.20.1", count: 3 },
    interval: 60,
    okRate: 0.985,
    latency: 38,
  },
  {
    name: "DNS 解析",
    type: "dns",
    spec: { name: "example.com", record_type: "A", resolver: "1.1.1.1:53" },
    interval: 300,
    okRate: 1,
    latency: 18,
  },
  {
    name: "主站证书",
    type: "tls",
    spec: { host: "www.example.com", port: 443, warn_days: 14 },
    interval: 3600,
    okRate: 1,
    latency: 95,
  },
  { name: "备份任务心跳", type: "push", spec: {}, interval: 3600, okRate: 0.97, latency: 0 },
];

function monitorResult(id: number, s: MonitorSeed, ts: number, forceOk?: boolean): MonitorResult {
  const ok = forceOk ?? rand() < s.okRate;
  return {
    monitor_id: id,
    ts,
    ok,
    latency_ms: ok ? Math.round(s.latency * between(0.7, 1.5)) : 0,
    status_code: s.type === "http" ? (ok ? 200 : 502) : 0,
    cert_expire: s.type === "tls" ? Math.floor((now() + 9 * DAY) / 1000) : 0,
    error: ok ? "" : s.type === "http" ? "HTTP 502 Bad Gateway" : "i/o timeout",
  };
}

interface MockMonitor {
  monitor: Monitor;
  seed: MonitorSeed;
  days: DayUptime[];
  cleared?: number;
}

function makeMonitor(s: MonitorSeed, i: number): MockMonitor {
  const id = i + 1;
  const recent: MonitorResult[] = [];
  for (let k = 39; k >= 0; k--) {
    const forced = s.down && k < 4 ? false : undefined;
    recent.push(monitorResult(id, s, now() - k * s.interval * 1000, forced));
  }
  const last = recent[recent.length - 1];
  const status: MonitorStatus = {
    monitor_id: id,
    state: last.ok ? "up" : "down",
    since: now() - (last.ok ? between(2, 20) * DAY : 4 * s.interval * 1000),
    failures: s.down ? 4 : 0,
    last,
  };
  const today = Math.floor(now() / DAY);
  const days: DayUptime[] = Array.from({ length: 90 }, (_, d) => {
    const total = Math.round(86400 / Math.max(s.interval, 60));
    const bad = rand() < 0.08 ? Math.round(total * between(0.01, 0.2)) : rand() < (1 - s.okRate) * 6 ? 1 : 0;
    return {
      day: (today - 89 + d) * DAY,
      total: d < 12 && i === 9 ? 0 : total,
      ok: d < 12 && i === 9 ? 0 : total - bad,
    };
  });
  const okCount = recent.filter((r) => r.ok).length;
  return {
    seed: s,
    days,
    monitor: {
      id,
      name: s.name,
      type: s.type,
      spec: s.spec,
      executor: s.executor !== undefined ? agents[s.executor].agent.id : "server",
      interval_s: s.interval,
      timeout_s: 10,
      retries: 2,
      enabled: true,
      public: i < 8,
      push_token: s.type === "push" ? "psh_7d1c0f3e9b2a" : undefined,
      status,
      uptime_24h: okCount / recent.length,
      uptime_7d: Math.min(1, okCount / recent.length + 0.002),
      recent,
    },
  };
}

const monitors: MockMonitor[] = monitorSeeds.map(makeMonitor);

const latencyRanges: Record<string, [number, number]> = {
  "1h": [3600e3, 60e3],
  "6h": [6 * 3600e3, 180e3],
  "24h": [DAY, 600e3],
  "7d": [7 * DAY, 3600e3],
  "30d": [30 * DAY, 4 * 3600e3],
};

// mockLatency mirrors /api/monitors/{id}/latency: buckets no narrower than
// the slowest interval, with a slow wave, noise and the odd spike or outage.
function mockLatency(list: MockMonitor[], range: string): LatencyData {
  const [span, base] = latencyRanges[range] ?? latencyRanges["24h"];
  const step = Math.max(base, ...list.map((m) => m.seed.interval * 1000));
  const last = Math.floor(now() / step);
  const times = Array.from(
    { length: Math.floor(span / step) },
    (_, i) => (last - Math.floor(span / step) + 1 + i) * step,
  );
  return {
    step,
    times,
    series: list.map((m) => {
      const s = m.seed;
      const checks = times.map(() => Math.max(1, Math.round(step / (s.interval * 1000))));
      const failed = checks.map((c) =>
        rand() < (1 - s.okRate) * 3 ? Math.max(1, Math.round(c * between(0.1, 1))) : 0,
      );
      if (m.cleared) {
        times.forEach((t, i) => {
          if (t < m.cleared!) checks[i] = failed[i] = 0;
        });
      }
      const avg = times.map((t, i) => {
        if (s.type === "push" || checks[i] === 0 || failed[i] === checks[i]) return null;
        const wave = 1 + 0.18 * Math.sin(t / (5 * 3600e3) + m.monitor.id);
        const spike = rand() < 0.03 ? between(1.8, 3.5) : 1;
        return Math.round(s.latency * wave * between(0.85, 1.15) * spike * 10) / 10;
      });
      return {
        id: m.monitor.id,
        name: s.name,
        type: s.type,
        avg,
        min: avg.map((v) => (v == null ? null : Math.round(v * 0.7))),
        max: avg.map((v) => (v == null ? null : Math.round(v * 1.6))),
        checks,
        failed,
      };
    }),
  };
}

const channels: Channel[] = [
  {
    id: 1,
    name: "运维群",
    type: "telegram",
    config: { bot_token: "••••••", chat_id: "-1001234567890" },
    enabled: true,
  },
  {
    id: 2,
    name: "值班邮箱",
    type: "email",
    config: {
      host: "smtp.example.com",
      port: "465",
      username: "alert@example.com",
      from: "alert@example.com",
      to: "oncall@example.com",
    },
    enabled: true,
  },
];

const rules: AlertRule[] = [
  {
    id: 1,
    name: "主机离线",
    kind: "offline",
    target: "*",
    threshold: 0,
    duration_s: 60,
    channel_ids: [1, 2],
    enabled: true,
  },
  {
    id: 2,
    name: "CPU 持续过高",
    kind: "cpu",
    target: "*",
    threshold: 90,
    duration_s: 300,
    channel_ids: [1],
    enabled: true,
  },
  {
    id: 3,
    name: "内存不足",
    kind: "mem",
    target: "*",
    threshold: 90,
    duration_s: 300,
    channel_ids: [1],
    enabled: true,
  },
  {
    id: 4,
    name: "磁盘将满",
    kind: "disk",
    target: "*",
    threshold: 85,
    duration_s: 600,
    channel_ids: [1, 2],
    enabled: true,
  },
  {
    id: 5,
    name: "服务故障",
    kind: "monitor_down",
    target: "*",
    threshold: 0,
    duration_s: 0,
    channel_ids: [1, 2],
    enabled: true,
  },
  {
    id: 6,
    name: "证书即将过期",
    kind: "cert_expiry",
    target: "*",
    threshold: 14,
    duration_s: 0,
    channel_ids: [2],
    enabled: false,
  },
];

const a = (name: string) => agents.find((x) => x.agent.name === name)!.agent;
const events: AlertEvent[] = [
  {
    id: 14,
    rule_id: 6,
    rule_name: "证书即将过期",
    kind: "cert_expiry",
    target: "9",
    target_name: "主站证书",
    state: "firing",
    message: "监控 主站证书 证书将在 9 天后过期",
    value: 9,
    started_at: now() - 50 * 60_000,
    resolved_at: 0,
  },
  {
    id: 13,
    rule_id: 2,
    rule_name: "CPU 持续过高",
    kind: "cpu",
    target: a("sg-proxy-01").id,
    target_name: "sg-proxy-01",
    state: "resolved",
    message: "主机 sg-proxy-01 CPU 使用率 96.1% 超过 90%",
    value: 96.1,
    started_at: now() - 7 * 3600_000,
    resolved_at: now() - 6.5 * 3600_000,
  },
  {
    id: 12,
    rule_id: 5,
    rule_name: "服务故障",
    kind: "monitor_down",
    target: "1",
    target_name: "官网",
    state: "resolved",
    message: "监控 官网 故障：context deadline exceeded",
    value: 0,
    started_at: now() - 11 * 3600_000,
    resolved_at: now() - 11 * 3600_000 + 4 * 60_000,
  },
  {
    id: 11,
    rule_id: 1,
    rule_name: "主机离线",
    kind: "offline",
    target: a("win-build-01").id,
    target_name: "win-build-01",
    state: "resolved",
    message: "主机 win-build-01 离线",
    value: 0,
    started_at: now() - 30 * 3600_000,
    resolved_at: now() - 30 * 3600_000 + 9 * 60_000,
  },
  {
    id: 10,
    rule_id: 5,
    rule_name: "服务故障",
    kind: "monitor_down",
    target: "8",
    target_name: "DNS 解析",
    state: "resolved",
    message: "监控 DNS 解析 故障：no such host",
    value: 0,
    started_at: now() - 2.5 * DAY,
    resolved_at: now() - 2.5 * DAY + 60_000,
  },
  {
    id: 9,
    rule_id: 1,
    rule_name: "主机离线",
    kind: "offline",
    target: a("sh-office-nas").id,
    target_name: "sh-office-nas",
    state: "firing",
    message: "主机 sh-office-nas 离线",
    value: 0,
    started_at: now() - 3 * 3600_000,
    resolved_at: 0,
  },
  {
    id: 8,
    rule_id: 5,
    rule_name: "服务故障",
    kind: "monitor_down",
    target: "4",
    target_name: "支付回调",
    state: "firing",
    message: "监控 支付回调 故障：HTTP 502 Bad Gateway",
    value: 0,
    started_at: now() - 4 * 60_000,
    resolved_at: 0,
  },
  {
    id: 7,
    rule_id: 2,
    rule_name: "CPU 持续过高",
    kind: "cpu",
    target: a("la-media-01").id,
    target_name: "la-media-01",
    state: "firing",
    message: "主机 la-media-01 CPU 使用率 92.4% 超过 90%",
    value: 92.4,
    started_at: now() - 18 * 60_000,
    resolved_at: 0,
  },
  {
    id: 6,
    rule_id: 4,
    rule_name: "磁盘将满",
    kind: "disk",
    target: a("tokyo-db-01").id,
    target_name: "tokyo-db-01",
    state: "resolved",
    message: "主机 tokyo-db-01 磁盘使用率 87.0% 超过 85%",
    value: 87,
    started_at: now() - 26 * 3600_000,
    resolved_at: now() - 20 * 3600_000,
  },
  {
    id: 5,
    rule_id: 5,
    rule_name: "服务故障",
    kind: "monitor_down",
    target: "2",
    target_name: "API 网关",
    state: "resolved",
    message: "监控 API 网关 故障：i/o timeout",
    value: 0,
    started_at: now() - 2 * DAY,
    resolved_at: now() - 2 * DAY + 7 * 60_000,
  },
  {
    id: 4,
    rule_id: 1,
    rule_name: "主机离线",
    kind: "offline",
    target: a("sg-proxy-01").id,
    target_name: "sg-proxy-01",
    state: "resolved",
    message: "主机 sg-proxy-01 离线",
    value: 0,
    started_at: now() - 3 * DAY,
    resolved_at: now() - 3 * DAY + 3 * 60_000,
  },
  {
    id: 3,
    rule_id: 3,
    rule_name: "内存不足",
    kind: "mem",
    target: a("la-media-01").id,
    target_name: "la-media-01",
    state: "resolved",
    message: "主机 la-media-01 内存使用率 93.1% 超过 90%",
    value: 93.1,
    started_at: now() - 5 * DAY,
    resolved_at: now() - 5 * DAY + 42 * 60_000,
  },
  {
    id: 2,
    rule_id: 5,
    rule_name: "服务故障",
    kind: "monitor_down",
    target: "7",
    target_name: "香港出口",
    state: "resolved",
    message: "监控 香港出口 故障：100% packet loss",
    value: 0,
    started_at: now() - 8 * DAY,
    resolved_at: now() - 8 * DAY + 2 * 60_000,
  },
];

const rangeMs: Record<string, number> = {
  "15m": 15 * 60_000,
  "1h": 3600_000,
  "6h": 6 * 3600_000,
  "24h": DAY,
  "7d": 7 * DAY,
};

function metrics(m: MockAgent, range: string): MetricPoint[] {
  const span = rangeMs[range] ?? 3600_000;
  const points = 120;
  const step = span / points;
  const s = m.seed;
  const memTotal = s.memGB * GB;
  if (!s.online) {
    return [];
  }
  return Array.from({ length: points }, (_, i) => {
    const t = now() - span + i * step;
    const wave = Math.sin((t / DAY) * Math.PI * 2) * 0.35 + Math.sin(i / 7) * 0.12;
    const cpu = Math.min(100, Math.max(1, s.cpu * (1 + wave) + (Math.random() - 0.5) * 8));
    const net = Math.max(0, s.net * (1 + wave) * between(0.75, 1.25));
    return {
      ts: Math.round(t),
      cpu,
      load1: (cpu / 100) * s.cores,
      mem_used: memTotal * Math.min(0.98, s.mem * (1 + wave * 0.1)),
      swap_used: 0,
      disk_used: s.diskGB * GB * s.disk,
      net_in: net,
      net_out: net * 0.6,
      disk_read: between(0, 10) * MB,
      disk_write: between(0, 5) * MB,
      tcp: Math.round(between(80, 700)),
      udp: Math.round(between(5, 50)),
      procs: Math.round(between(120, 260)),
    };
  });
}

function overview(): Overview {
  const online = agents.filter((x) => x.agent.state.online);
  return {
    agents_total: agents.length,
    agents_online: online.length,
    monitors_total: monitors.length,
    monitors_up: monitors.filter((x) => x.monitor.status.state === "up").length,
    monitors_down: monitors.filter((x) => x.monitor.status.state === "down").length,
    alerts_firing: events.filter((e) => e.state === "firing").length,
    ...deepCounts(agents.map((x) => x.agent)),
    net_in: online.reduce((n, x) => n + (x.agent.state.latest?.net_in ?? 0), 0),
    net_out: online.reduce((n, x) => n + (x.agent.state.latest?.net_out ?? 0), 0),
    server_time: now(),
    recent_events: [...events].sort((x, y) => y.started_at - x.started_at).slice(0, 40),
  };
}

// orderedStatus lays out a status document in a page's service order, like
// the server; only console previews keep the ids.
function orderedStatus(doc: PublicStatus, order: string[] | null | undefined, withIds: boolean): PublicStatus {
  const out = orderServices(doc, serviceItems(doc, order ?? []));
  if (!withIds) {
    out.monitors = out.monitors.map((x) => ({ ...x, id: undefined }));
    out.service_groups = out.service_groups?.map((g) => ({ ...g, id: undefined }));
  }
  return out;
}

function defaultStatus(withIds: boolean): PublicStatus {
  const doc = publicStatus();
  const ids = monitors.filter((x) => x.monitor.public).map((x) => x.monitor.id);
  doc.service_groups = groups
    .filter((g) => g.public)
    .map((g) => ({ id: g.id, name: g.name, monitors: g.monitors.map((id) => ids.indexOf(id)).filter((i) => i >= 0) }))
    .filter((g) => g.monitors.length > 0);
  return orderedStatus(doc, withIds ? [] : getDefaultTheme().service_order, withIds);
}

// groupStatus is a group's page: included groups bring their hosts and
// services, folded per group, like the server.
function groupStatus(g: StatusGroup, order: string[] | null | undefined, withIds: boolean): PublicStatus {
  const kids = (g.groups ?? []).map((id) => groups.find((x) => x.id === id)).filter((x) => !!x);
  const merged = {
    ...g,
    agents: [...new Set([...g.agents, ...kids.flatMap((k) => k.agents)])],
    monitors: [...new Set([...g.monitors, ...kids.flatMap((k) => k.monitors)])],
  };
  const doc = publicStatus(merged);
  const ids = merged.monitors.filter((id) => monitors.some((x) => x.monitor.id === id));
  doc.service_groups = kids
    .map((k) => ({ id: k.id, name: k.name, monitors: k.monitors.map((id) => ids.indexOf(id)).filter((i) => i >= 0) }))
    .filter((x) => x.monitors.length > 0);
  return orderedStatus(doc, order, withIds);
}

function publicStatus(group?: StatusGroup): PublicStatus {
  const pub = group
    ? group.monitors.flatMap((id) => monitors.filter((x) => x.monitor.id === id))
    : monitors.filter((x) => x.monitor.public);
  const shown = group
    ? group.agents.flatMap((id) => agents.filter((x) => x.agent.id === id))
    : agents.filter((x) => x.agent.public);
  return {
    group: group && { name: group.name, slug: group.slug, description: group.description },
    theme: group ? group.theme : getDefaultTheme(),
    agents: shown.map(({ agent: ag }) => {
      const l = ag.state.latest;
      return {
        name: ag.name,
        group: ag.group,
        online: ag.state.online,
        cpu: l?.cpu ?? 0,
        mem_pct: l ? (l.mem_used / ag.host_info.mem_total) * 100 : 0,
        disk_pct: l ? (l.disk_used / ag.host_info.disk_total) * 100 : 0,
        net_in: l?.net_in ?? 0,
        net_out: l?.net_out ?? 0,
        uptime: l?.uptime ?? 0,
        platform: ag.host_info.platform,
      };
    }),
    monitors: pub.map(({ monitor: m, days }) => ({
      id: m.id,
      name: m.name,
      type: m.type,
      state: m.status.state,
      uptime_24h: m.uptime_24h,
      recent: m.recent.map((r) => r.ok),
      checks: m.recent.map((r) => ({ ts: r.ts, ok: r.ok })),
      days,
    })),
    days: (pub[0]?.days ?? []).map((d, i) => ({
      day: d.day,
      total: pub.reduce((n, x) => n + x.days[i].total, 0),
      ok: pub.reduce((n, x) => n + x.days[i].ok, 0),
    })),
    server_time: now(),
  };
}

function credentials(ag: Agent): AgentCredentials {
  const token = "aca_mock" + Math.random().toString(36).slice(2, 18);
  const ws = "wss://probe.example.com/agent/ws";
  return {
    agent: ag,
    token,
    base: "https://probe.example.com",
    endpoint: ws,
    config: `server:\n  endpoints:\n    - ${ws}\n  selection: auto\n  token: ${token}\n`,
    install: `curl -fsSL https://probe.example.com/install.sh | sudo sh -s -- --endpoint ${ws} --token ${token}`,
    install_windows: `[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072; & ([scriptblock]::Create((irm https://probe.example.com/install.ps1))) -Endpoint '${ws}' -Token '${token}'`,
  };
}

const clone = <T>(v: T): T => structuredClone(v);

const groups: StatusGroup[] = [
  {
    id: 1,
    name: "亚太节点",
    slug: "apac",
    description: "香港、东京与新加坡的边缘节点和对外入口。",
    domain: "status.example.com",
    public: true,
    sort_order: 0,
    agents: ["hk-edge-01", "hk-edge-02", "tokyo-app-01", "sg-proxy-01"].map((n) => a(n).id),
    monitors: [1, 2, 7],
    groups: [3],
    theme: groupThemes.apac,
    created_at: now() - 40 * DAY,
    updated_at: now() - 2 * DAY,
  },
  {
    id: 2,
    name: "支付业务",
    slug: "payments",
    description: "支付回调、数据库与缓存。",
    domain: "",
    public: true,
    sort_order: 1,
    agents: ["tokyo-db-01", "la-media-01"].map((n) => a(n).id),
    monitors: [4, 5, 6, 9],
    theme: groupThemes.payments,
    created_at: now() - 30 * DAY,
    updated_at: now() - 5 * DAY,
  },
  {
    id: 3,
    name: "内部工具",
    slug: "internal",
    description: "",
    domain: "",
    public: false,
    sort_order: 2,
    agents: ["win-build-01", "mac-ci-01", "sh-office-nas", "fra-backup-01"].map((n) => a(n).id),
    monitors: [3, 8],
    theme: groupThemes.internal,
    created_at: now() - 12 * DAY,
    updated_at: now() - 12 * DAY,
  },
];

const users: User[] = [
  {
    id: 1,
    username: "admin",
    role: "admin",
    created_at: now() - 60 * DAY,
    last_login_at: now() - 3600_000,
    sessions: 2,
  },
  { id: 2, username: "ops", role: "admin", created_at: now() - 21 * DAY, last_login_at: now() - 2 * DAY, sessions: 1 },
  { id: 3, username: "dev-viewer", role: "viewer", created_at: now() - 9 * DAY, last_login_at: now() - 5 * DAY },
  { id: 4, username: "intern", role: "viewer", created_at: now() - 2 * DAY },
];

const apiKeys: ApiKey[] = [
  {
    id: 2,
    user_id: 1,
    username: "admin",
    name: "Grafana 数据源",
    prefix: "acs_Zk3q9P",
    expires_at: 0,
    last_used_at: now() - 4 * 60_000,
    created_at: now() - 20 * DAY,
  },
  {
    id: 1,
    user_id: 2,
    username: "ops",
    name: "CI 部署脚本",
    prefix: "acs_7hWm2x",
    expires_at: now() + 45 * DAY,
    last_used_at: now() - 3 * DAY,
    created_at: now() - 45 * DAY,
  },
];
let nextId = 100;

// preferences survive reloads, like the real per-user server storage
const PREFS_KEY = "acagent.mock.prefs";
const prefs: Record<string, unknown> = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}");

// --- plugins ---------------------------------------------------------------

const sha = (seed: string) =>
  Array.from({ length: 64 }, (_, i) => ((seed.charCodeAt(i % seed.length) * (i + 7)) % 16).toString(16)).join("");

const pluginIndex: PluginIndexEntry[] = [
  {
    name: "docker",
    icon: "container",
    title: "Docker 容器",
    version: "0.4.1",
    description: "列出容器的状态、重启次数和 CPU / 内存占用。需要 Agent 能访问 docker.sock。",
    author: "AxT-Team",
  },
  {
    name: "openai-usage",
    icon: "bot",
    title: "OpenAI 接口用量",
    version: "1.2.0",
    description: "定期调用兼容 OpenAI 的接口，记录可用性、延迟和账户余额。",
    author: "AxT-Team",
  },
  {
    name: "nginx-status",
    title: "Nginx 状态",
    version: "0.9.0",
    description: "读取 stub_status，上报活动连接数和每秒请求数。",
    author: "community/carol",
  },
  {
    name: "fleet-report",
    icon: "chart-column",
    title: "负载报告",
    version: "1.0.0",
    description: "只有页面的插件：读取面板里各主机的数据做汇总，不在主机上运行。",
    author: "community/erin",
  },
  {
    name: "smart-disk",
    title: "磁盘 SMART",
    version: "0.2.3",
    description: "通过 smartctl 读取磁盘健康状态、温度和已用寿命。",
    author: "community/dave",
  },
].map((e) => ({
  ...e,
  homepage: `https://github.com/example/acagent-plugin-${e.name}`,
  url:
    e.author === "AxT-Team"
      ? `https://raw.githubusercontent.com/AxT-Team/acagent-plugins-store/main/packages/${e.name}-${e.version}.zip`
      : `https://plugins.example.com/${e.name}-${e.version}.zip`,
  sha256: sha(e.name + e.version),
  size: 20_000 + e.name.length * 9_000,
  official: e.author === "AxT-Team",
}));

// config forms of the mock plugins, as their plugin.json would declare them
const mockSchemas: Record<string, ConfigSchema> = {
  docker: {
    fields: [
      {
        key: "include_stopped",
        type: "boolean",
        label: { "zh-CN": "包含已停止的容器", "en-US": "Include stopped containers" },
        default: true,
      },
      {
        key: "max_containers",
        type: "integer",
        label: { "zh-CN": "最多容器数", "en-US": "Max containers" },
        min: 1,
        max: 500,
        default: 100,
      },
      {
        key: "cpu_warn_pct",
        type: "number",
        label: { "zh-CN": "CPU 告警阈值 (%)", "en-US": "CPU warning (%)" },
        min: 1,
        max: 100,
        default: 80,
      },
      { key: "exclude_names", type: "string_list", label: { "zh-CN": "排除的容器名", "en-US": "Excluded containers" } },
    ],
  },
  "openai-usage": {
    fields: [
      {
        key: "endpoints",
        type: "list",
        label: { "zh-CN": "接口", "en-US": "Endpoints" },
        required: true,
        max_items: 10,
        fields: [
          { key: "name", type: "string", label: { "zh-CN": "名称", "en-US": "Name" }, required: true },
          {
            key: "base_url",
            type: "string",
            label: { "": "Base URL" },
            placeholder: { "": "https://api.openai.com/v1" },
            required: true,
          },
          { key: "api_key", type: "secret", label: { "": "API Key" } },
          {
            key: "probe_mode",
            type: "select",
            label: { "zh-CN": "检测方式", "en-US": "Probe" },
            options: [
              { value: "models", label: { "zh-CN": "列出模型", "en-US": "List models" } },
              { value: "chat", label: { "zh-CN": "发送一次对话", "en-US": "One chat request" } },
            ],
            default: "models",
          },
        ],
      },
    ],
  },
};

let pluginIndexURL = "https://plugins.example.com/index.json";

type MockPlugin = Omit<Plugin, "targets">;
const hostStates: Record<string, PluginHostState> = {};

const pluginList: MockPlugin[] = [
  {
    ...pluginFrom(pluginIndex[0]),
    enabled: true,
    agents: agents.slice(0, 4).map((a) => a.agent.id),
    has_page: true,
  },
];
pluginList.push({ ...pluginFrom(pluginIndex.find((e) => e.name === "fleet-report")!), has_page: true });
pluginList.push({
  ...pluginFrom(pluginIndex.find((e) => e.name === "openai-usage")!),
  config: JSON.stringify({
    endpoints: [
      {
        name: "OpenAI",
        base_url: "https://api.openai.com/v1",
        api_key: "********@endpoints.0.api_key",
        probe_mode: "chat",
      },
    ],
  }),
});
pluginList[0].agents.forEach((id, i) => {
  hostStates[`${pluginList[0].id}:${id}`] = i < 2 ? "running" : "untrusted";
});

function pluginFrom(e: PluginIndexEntry): MockPlugin {
  return {
    id: e.sha256,
    name: e.name,
    title: e.title,
    version: e.version,
    description: e.description,
    author: e.author,
    homepage: e.homepage,
    icon: e.icon,
    mode: "interval",
    interval_s: 60,
    has_page: e.name === "fleet-report",
    size: e.size,
    source: e.url,
    enabled: false,
    all_agents: false,
    agents: [],
    config: "{}",
    installed_at: now(),
    panel_only: e.name === "fleet-report",
    page_url: "",
    official: e.official,
    config_schema: mockSchemas[e.name] ?? null,
  };
}

function pluginData(p: MockPlugin, agentId: string): unknown {
  const n = agentId.charCodeAt(agentId.length - 1);
  if (p.name === "docker") {
    return {
      running: 3 + (n % 5),
      stopped: n % 2,
      containers: ["nginx", "postgres", "redis"].map((name, i) => ({
        name,
        state: "running",
        cpu_pct: Math.round(between(0.2, 14) * 10) / 10,
        mem_mb: Math.round(between(30, 600)),
        restarts: (n + i) % 3 === 0 ? 1 : 0,
      })),
    };
  }
  return { ok: true, latency_ms: Math.round(between(80, 900)), value: Math.round(between(1, 100)) };
}

function pluginView(p: MockPlugin): Plugin {
  const ids = !p.enabled ? [] : p.all_agents ? agents.map((a) => a.agent.id) : p.agents;
  const targets: PluginTarget[] = agents
    .filter((a) => ids.includes(a.agent.id))
    .map((a) => {
      const enabled = a.agent.host_info.features?.plugins ?? false;
      const state: PluginHostState = !a.agent.state.online
        ? "pending"
        : !enabled
          ? "disabled"
          : (hostStates[`${p.id}:${a.agent.id}`] ?? "untrusted");
      return {
        agent_id: a.agent.id,
        agent_name: a.agent.name,
        online: a.agent.state.online,
        plugins_enabled: enabled,
        state,
        error: "",
        updated_at: now() - 20_000,
        report:
          state === "running"
            ? {
                plugin_id: p.id,
                agent_id: a.agent.id,
                ts: now() - Math.round(between(2, 50)) * 1000,
                ok: true,
                data: pluginData(p, a.agent.id),
                error: "",
                duration_ms: Math.round(between(8, 240)),
              }
            : null,
      };
    });
  return { ...p, targets };
}

function installMock(p: MockPlugin): Plugin {
  const old = pluginList.findIndex((x) => x.name === p.name);
  if (old >= 0) {
    const prev = pluginList[old];
    Object.assign(p, { enabled: prev.enabled, all_agents: prev.all_agents, agents: prev.agents, config: prev.config });
    pluginList.splice(old, 1);
  }
  pluginList.push(p);
  return pluginView(p);
}

// The mock pages are srcdoc documents, so the two files the server would
// serve under /api/public are inlined from the server's own copies.
const pageHead = `<!doctype html><meta charset="utf-8"><style>${pluginUICss}</style><script>${pluginSdkJs.replaceAll("</script", "<\\/script")}</script>`;

// A page-only plugin: it reads the host list through the console.
const fleetPage = `${pageHead}
<div class="ac-page"><div class="ac-header"><div><h1 class="ac-title">负载报告</h1><p class="ac-sub">纯页面插件：经面板只读接口读取主机列表</p></div></div>
<div class="ac-grid ac-grid-3" id="stats"></div><div class="ac-section" id="root"><p class="ac-note">读取中…</p></div></div><script>
var h=acagent.h;
function stat(l,v){return h("div",{class:"ac-card"},h("div",{class:"ac-stat-label"},l),h("div",{class:"ac-stat-value"},v))}
acagent.get("/api/agents").then(function(hosts){
document.getElementById("stats").replaceChildren(stat("主机",hosts.length),stat("在线",hosts.filter(function(x){return x.state.online}).length),stat("CPU 核合计",hosts.reduce(function(n,x){return n+x.host_info.cpu_cores},0)));
document.getElementById("root").replaceChildren(h("div",{class:"ac-table-wrap"},h("table",{class:"ac-table"},
h("thead",null,h("tr",null,h("th",null,"主机"),h("th",null,"状态"),h("th",{class:"ac-num"},"CPU 核"),h("th",{class:"ac-num"},"内存 GB"))),
h("tbody",null,hosts.map(function(x){return h("tr",{class:x.state.online?"":"ac-off"},h("td",null,x.name),
h("td",null,h("span",{class:"ac-badge "+(x.state.online?"ac-ok":"")},x.state.online?"在线":"离线")),
h("td",{class:"ac-num"},x.host_info.cpu_cores),h("td",{class:"ac-num"},(x.host_info.mem_total/1073741824).toFixed(1)))})))))},
function(e){document.getElementById("root").replaceChildren(h("p",{class:"ac-note ac-err"},"读取失败："+e.message))});
</script>`;

const dockerPage = `${pageHead}
<div class="ac-page"><div class="ac-header"><div><h1 class="ac-title">Docker 容器</h1><p class="ac-sub">各主机上的容器状态与资源占用</p></div></div>
<div class="ac-stack" id="root"></div></div><script>
var h=acagent.h;
acagent.onData(function(m){document.getElementById("root").replaceChildren.apply(document.getElementById("root"),m.hosts.map(function(x){
var d=x.report&&x.report.ok?x.report.data:null;
var head=h("div",{class:"ac-row"},h("span",{class:"ac-dot "+(d?"ac-ok":"")}),h("strong",null,x.agent_name),
h("span",{class:"ac-badge "+(d?"ac-ok":x.state==="untrusted"?"ac-warn":"")},d?d.running+" 个运行中":x.state));
if(!d)return h("div",{class:"ac-card ac-off"},head);
return h("div",{class:"ac-card"},head,h("table",{class:"ac-table",style:{marginTop:"10px"}},
h("thead",null,h("tr",null,h("th",null,"容器"),h("th",null,"状态"),h("th",null,"CPU"),h("th",{class:"ac-num"},"内存 MB"),h("th",{class:"ac-num"},"重启"))),
h("tbody",null,d.containers.map(function(c){return h("tr",null,h("td",{class:"ac-mono"},c.name),
h("td",null,h("span",{class:"ac-badge "+(c.state==="running"?"ac-ok":"ac-err")},c.state)),
h("td",null,h("div",{class:"ac-row"},h("div",{class:"ac-bar"},h("i",{style:{width:Math.min(100,c.cpu_pct*5)+"%"}})),h("span",{class:"ac-muted"},c.cpu_pct+"%"))),
h("td",{class:"ac-num"},c.mem_mb),h("td",{class:"ac-num"},c.restarts))}))))}))});
</script>`;

// The pages the mock plugins ship; real ones come from the package.
export const mockPluginPages: Record<string, string> = { docker: dockerPage, "fleet-report": fleetPage };

function pluginRoute(method: string, p: string, body: unknown): unknown {
  if (p === "/api/plugins") return pluginList.map(pluginView);
  if (p === "/api/plugins/store") {
    if (method === "PUT") {
      pluginIndexURL = (body as { index_url: string }).index_url;
      return undefined;
    }
    return { index_url: pluginIndexURL, plugins: pluginIndexURL ? pluginIndex : [], error: "" };
  }
  if (p === "/api/plugins/install") {
    const b = body as { sha256: string; accept_risk: boolean };
    const e = pluginIndex.find((x) => x.sha256 === b.sha256);
    if (!e || !b.accept_risk) throw new ApiError(400, "插件不在仓库里");
    return installMock(pluginFrom(e));
  }
  if (p === "/api/plugins/upload") {
    const file = body as File;
    const name =
      (file.name ?? "plugin")
        .replace(/\.zip$/i, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40) || "plugin";
    return installMock({
      ...pluginFrom({ ...pluginIndex[0], name, title: name, version: "0.0.1", sha256: sha(name + file.size) }),
      description: "手动上传的插件（mock 不解析插件包）。",
      author: "",
      homepage: "",
      size: file.size,
      source: "upload",
    });
  }
  const r = p.match(/^\/api\/plugins\/([0-9a-f]{64})$/);
  if (r) {
    const i = pluginList.findIndex((x) => x.id === r[1]);
    if (i < 0) throw new ApiError(404, "not found");
    if (method === "DELETE") {
      pluginList.splice(i, 1);
      return undefined;
    }
    const b = body as Partial<MockPlugin> & { config?: unknown };
    Object.assign(pluginList[i], b, b.config === undefined ? {} : { config: JSON.stringify(b.config) });
    // pretend the first targeted host gets trusted right away
    const first = pluginView(pluginList[i]).targets.find((t) => t.plugins_enabled && t.online);
    if (first) hostStates[`${r[1]}:${first.agent_id}`] = "running";
    return pluginView(pluginList[i]);
  }
  return null;
}

let mockNotifyLang: "zh-CN" | "en-US" = "zh-CN";
const mockDb: DatabaseInfo = {
  stats: {
    size: 412 * 1024 * 1024,
    wal_size: 6 * 1024 * 1024,
    free_size: 57 * 1024 * 1024,
    tables: [
      { name: "metrics_raw", rows: 1_728_000, oldest: Date.now() - 24 * 3600_000 },
      { name: "metrics_1m", rows: 201_600, oldest: Date.now() - 14 * 86400_000 },
      { name: "monitor_results", rows: 1_296_000, oldest: Date.now() - 90 * 86400_000 },
      { name: "file_results", rows: 86_400, oldest: Date.now() - 30 * 86400_000 },
      { name: "plugin_reports", rows: 4_000, oldest: Date.now() - 3 * 86400_000 },
      { name: "alert_events", rows: 214, oldest: Date.now() - 120 * 86400_000 },
      { name: "process_events", rows: 1_530, oldest: Date.now() - 96 * 86400_000 },
      { name: "notifications", rows: 642, oldest: Date.now() - 120 * 86400_000 },
    ],
    last_prune: Date.now() - 37 * 60_000,
    last_compact: 0,
  },
  retention: { raw: 24, minute: 336, results: 2160, files: 720, events: 4320 },
  retention_config: { raw: 24, minute: 336, results: 2160, files: 720, events: 4320 },
  retention_custom: false,
};

function route(method: string, path: string, body: unknown): unknown {
  const url = new URL(path, window.location.origin);
  const p = url.pathname;
  const m = (re: RegExp) => p.match(re);
  let r: RegExpMatchArray | null;

  if (p.startsWith("/api/plugins")) {
    const out = pluginRoute(method, p, body);
    if (out !== null) return out;
  }
  if (p === "/api/auth/me" || p === "/api/auth/login") return { id: 1, username: "admin", role: mockRole };
  if (p === "/api/channel-types") return channelKinds;
  if (p === "/api/status-theme") return method === "PUT" ? setDefaultTheme(body as StatusTheme) : getDefaultTheme();
  if ((r = m(/^\/api\/groups\/(\d+)\/status$/))) {
    const g = groups.find((x) => x.id === Number(r![1]));
    if (!g) throw new ApiError(404, "not found");
    return groupStatus(g, [], true);
  }
  if (p === "/api/status-theme/preview") return defaultStatus(true);
  if (p === "/api/auth/logout") return undefined;
  if (p === "/api/overview") return overview();
  if (p === "/api/about") {
    return {
      version: "0.1.0",
      go_version: "go1.24.3",
      os: "linux",
      arch: "amd64",
      started_at: Date.now() - 19 * 86400_000 - 5 * 3600_000,
      notify_lang: mockNotifyLang,
    };
  }
  if (p === "/api/notify-lang") {
    mockNotifyLang = (body as { lang: "zh-CN" | "en-US" }).lang;
    return undefined;
  }
  if (p === "/api/database") return mockDb;
  if (p === "/api/database/retention") {
    mockDb.retention = method === "DELETE" ? { ...mockDb.retention_config } : (body as Retention);
    mockDb.retention_custom = method !== "DELETE";
    return undefined;
  }
  if (p === "/api/database/prune") {
    mockDb.stats.last_prune = Date.now();
    return { deleted: 18432 };
  }
  if (p === "/api/database/compact") {
    const before = mockDb.stats.size;
    mockDb.stats.size -= mockDb.stats.free_size;
    mockDb.stats.free_size = 0;
    mockDb.stats.last_compact = Date.now();
    return { before, after: mockDb.stats.size };
  }
  if (p === "/api/public/status") return defaultStatus(false);
  if ((r = m(/^\/api\/public\/status\/([^/]+)$/))) {
    const g = groups.find((x) => x.slug === r![1] && x.public);
    if (!g) throw new ApiError(404, "status page not found");
    return groupStatus(g, g.theme?.service_order, false);
  }
  if (p === "/api/auth/password") {
    const b = body as { current: string; password: string };
    if (b.current !== "admin12345") throw new ApiError(400, "当前密码不正确（mock 中为 admin12345）");
    return undefined;
  }

  if (p === "/api/groups") {
    if (method === "POST") {
      const g = { ...(body as StatusGroup), id: nextId++, created_at: now(), updated_at: now() };
      groups.push(g);
      return g;
    }
    return groups;
  }
  if ((r = m(/^\/api\/groups\/(\d+)\/latency$/))) {
    const g = groups.find((x) => x.id === Number(r![1]));
    const list = (g?.monitors ?? []).map((id) => monitors.find((x) => x.monitor.id === id)).filter((x) => !!x);
    return mockLatency(list, url.searchParams.get("range") ?? "24h");
  }
  if ((r = m(/^\/api\/groups\/(\d+)$/))) {
    const i = groups.findIndex((x) => x.id === Number(r![1]));
    if (method === "DELETE") return void groups.splice(i, 1);
    groups[i] = { ...groups[i], ...(body as StatusGroup), id: groups[i].id, updated_at: now() };
    return groups[i];
  }

  if (p === "/api/users") {
    if (method === "POST") {
      const b = body as { username: string; role?: User["role"] };
      if (users.some((u) => u.username === b.username)) throw new ApiError(409, "用户名已存在");
      const u: User = { id: nextId++, username: b.username, role: b.role ?? "viewer", created_at: now() };
      users.push(u);
      return u;
    }
    return users;
  }
  if ((r = m(/^\/api\/users\/(\d+)\/password$/))) return undefined;
  if ((r = m(/^\/api\/users\/(\d+)\/role$/))) {
    if (Number(r[1]) === 1) throw new ApiError(400, "不能修改自己的权限组");
    const u = users.find((x) => x.id === Number(r![1]));
    if (u) u.role = (body as { role: User["role"] }).role;
    return undefined;
  }
  if ((r = m(/^\/api\/users\/(\d+)\/sessions$/))) {
    const u = users.find((x) => x.id === Number(r![1]));
    if (u) u.sessions = 0;
    return undefined;
  }
  if ((r = m(/^\/api\/users\/(\d+)$/))) {
    if (Number(r[1]) === 1) throw new ApiError(400, "不能删除当前登录的账户");
    users.splice(
      users.findIndex((u) => u.id === Number(r![1])),
      1,
    );
    return undefined;
  }

  if (p === "/api/keys") {
    if (method === "POST") {
      const b = body as { name: string; expires_days: number };
      const key = "acs_" + Array.from({ length: 32 }, () => Math.random().toString(36)[2]).join("");
      const k: ApiKey = {
        id: nextId++,
        user_id: 1,
        username: "admin",
        name: b.name,
        prefix: key.slice(0, 10),
        expires_at: b.expires_days ? now() + b.expires_days * DAY : 0,
        last_used_at: 0,
        created_at: now(),
      };
      apiKeys.unshift(k);
      return { key, api_key: k };
    }
    return apiKeys;
  }
  if ((r = m(/^\/api\/keys\/(\d+)$/))) {
    apiKeys.splice(
      apiKeys.findIndex((k) => k.id === Number(r![1])),
      1,
    );
    return undefined;
  }

  if ((r = m(/^\/api\/prefs\/([a-z][a-z0-9_.-]*)$/))) {
    if (method === "PUT") {
      prefs[r[1]] = body;
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
      return body;
    }
    return prefs[r[1]] ?? null;
  }

  if (p === "/api/agents") {
    if (method === "POST") {
      const b = body as { name: string; group: string };
      const s: HostSeed = { ...hostSeeds[0], name: b.name || "new-host", group: b.group ?? "", online: false };
      const created = makeAgent(s, agents.length);
      created.agent.state.last_seen = 0;
      created.agent.last_seen_at = 0;
      agents.push(created);
      return credentials(created.agent);
    }
    return agents.map((x) => x.agent);
  }
  if ((r = m(/^\/api\/agents\/([^/]+)\/metrics$/))) {
    const found = agents.find((x) => x.agent.id === r![1]);
    return found ? metrics(found, url.searchParams.get("range") ?? "1h") : [];
  }
  if ((r = m(/^\/api\/agents\/([^/]+)\/(boost|token)$/))) {
    const found = agents.find((x) => x.agent.id === r![1]);
    return r[2] === "token" && found ? credentials(found.agent) : undefined;
  }
  if ((r = m(/^\/api\/agents\/([^/]+)$/))) {
    const i = agents.findIndex((x) => x.agent.id === r![1]);
    if (i < 0) throw new ApiError(404, "not found");
    if (method === "DELETE") return void agents.splice(i, 1);
    if (method === "PATCH") Object.assign(agents[i].agent, body);
    return agents[i].agent;
  }

  if (p === "/api/monitors") {
    if (method === "POST") {
      const b = body as Monitor;
      const mon = makeMonitor(
        { name: b.name, type: b.type, spec: b.spec, interval: b.interval_s || 60, okRate: 1, latency: 60 },
        nextId++,
      );
      Object.assign(mon.monitor, b, { id: mon.monitor.id, status: mon.monitor.status, recent: mon.monitor.recent });
      monitors.push(mon);
      return mon.monitor;
    }
    return monitors.map((x) => x.monitor);
  }
  if ((r = m(/^\/api\/monitors\/(\d+)\/latency$/))) {
    const found = monitors.find((x) => x.monitor.id === Number(r![1]));
    return mockLatency(found ? [found] : [], url.searchParams.get("range") ?? "24h");
  }
  if ((r = m(/^\/api\/monitors\/(\d+)\/results$/))) {
    const found = monitors.find((x) => x.monitor.id === Number(r![1]));
    if (method === "DELETE" && found) {
      const deleted = found.monitor.recent.length;
      found.cleared = now();
      found.monitor.recent = [];
      found.monitor.uptime_24h = -1;
      found.monitor.uptime_7d = -1;
      found.monitor.status = { monitor_id: found.monitor.id, state: "pending", since: now(), failures: 0, last: null };
      return { deleted };
    }
    return monitors.find((x) => x.monitor.id === Number(r![1]))?.monitor.recent ?? [];
  }
  if ((r = m(/^\/api\/monitors\/(\d+)$/))) {
    const i = monitors.findIndex((x) => x.monitor.id === Number(r![1]));
    if (method === "DELETE") return void monitors.splice(i, 1);
    Object.assign(monitors[i].monitor, body);
    return monitors[i].monitor;
  }

  if (p === "/api/alerts") return events;
  if (p === "/api/alert-rules") {
    if (method === "POST") {
      const rule = { ...(body as AlertRule), id: nextId++ };
      rules.push(rule);
      return rule;
    }
    return rules;
  }
  if ((r = m(/^\/api\/alert-rules\/(\d+)$/))) {
    const i = rules.findIndex((x) => x.id === Number(r![1]));
    if (method === "DELETE") return void rules.splice(i, 1);
    rules[i] = { ...rules[i], ...(body as AlertRule) };
    return rules[i];
  }

  if (p === "/api/channels") {
    if (method === "POST") {
      const ch = { ...(body as Channel), id: nextId++ };
      channels.push(ch);
      return ch;
    }
    return channels;
  }
  if ((r = m(/^\/api\/channels\/(\d+)\/test$/))) return { ok: true };
  if ((r = m(/^\/api\/channels\/(\d+)$/))) {
    const i = channels.findIndex((x) => x.id === Number(r![1]));
    if (method === "DELETE") return void channels.splice(i, 1);
    channels[i] = { ...channels[i], ...(body as Channel) };
    return channels[i];
  }

  const deep = deepRoute(
    method,
    url,
    body,
    agents.map((x) => x.agent),
  );
  if (deep !== NOT_HANDLED) return deep;

  throw new ApiError(404, `mock: no handler for ${method} ${p}`);
}

// VITE_MOCK_ROLE=viewer signs the mock session in as a read-only member.
const mockRole: User["role"] = import.meta.env.VITE_MOCK_ROLE === "viewer" ? "viewer" : "admin";
const viewerWrites = [
  /^POST \/api\/auth\/(password|logout|login)$/,
  /^PUT \/api\/prefs\//,
  /^(POST|DELETE) \/api\/keys/,
  /\/boost$/,
];

export async function mockRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
  await new Promise((r) => setTimeout(r, 120 + Math.random() * 180));
  const p = new URL(path, window.location.origin).pathname;
  if (mockRole === "viewer" && method !== "GET" && !viewerWrites.some((re) => re.test(`${method} ${p}`))) {
    throw new ApiError(403, "只读账户不能执行此操作，需要管理员权限");
  }
  const res = clone(route(method, path, body)) as T;
  return lang === "en-US" ? toEnglish(res) : res;
}

export interface LiveEvent {
  type: "agent" | "monitor" | "alert";
  data: unknown;
}

// startMockLive emulates the browser WebSocket: agent metrics every 2s and
// a monitor check result every few seconds.
export function startMockLive(emit: (e: LiveEvent) => void): () => void {
  const push = () => {
    for (const x of agents) {
      if (!x.agent.state.online) continue;
      const st = x.agent.state;
      st.latest = makeLatest(x.seed, st.latest ?? undefined);
      st.last_seen = now();
      x.agent.last_seen_at = st.last_seen;
      emit({ type: "agent", data: clone(st) });
    }
  };
  const check = () => {
    const x = monitors[Math.floor(Math.random() * monitors.length)];
    const res = monitorResult(x.monitor.id, x.seed, now(), x.seed.down ? false : undefined);
    x.monitor.recent = [...x.monitor.recent.slice(1), res];
    x.monitor.status = { ...x.monitor.status, last: res, state: res.ok ? "up" : "down" };
    emit({ type: "monitor", data: clone(x.monitor.status) });
  };
  push();
  const t1 = window.setInterval(push, 2000);
  const t2 = window.setInterval(check, 3500);
  return () => {
    window.clearInterval(t1);
    window.clearInterval(t2);
  };
}
