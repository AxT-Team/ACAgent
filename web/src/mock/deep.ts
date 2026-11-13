// Mock data for file and process monitoring, used by the mock backend.
import { ApiError } from "../api/client";
import type {
  Agent,
  FileResult,
  FileStatus,
  FileWatch,
  ProcessConfig,
  ProcessEvent,
  ProcessGroup,
  ProcessHost,
  ProcessRule,
  ProcessSnapshot,
} from "../api/types";

const MB = 1024 ** 2;
const GB = 1024 ** 3;
const DAY = 86_400_000;
const now = () => Date.now();
let nextId = 500;

export const NOT_HANDLED = Symbol("not handled");

const noLimits = { total_bytes: null, file_count: null, largest_bytes: null, growth_bytes: null };

const watches: Omit<FileWatch, "targets">[] = [
  {
    id: 1,
    name: "日志目录",
    agents: [],
    path: "/var/log",
    patterns: [],
    max_depth: 0,
    min_age_s: 0,
    interval_s: 600,
    timeout_s: 30,
    limits: { ...noLimits, total_bytes: 2 * GB },
    enabled: true,
    created_at: now() - 20 * DAY,
    updated_at: now() - 2 * DAY,
  },
  {
    id: 2,
    name: "Nginx 访问日志",
    agents: [],
    path: "/var/log/nginx",
    patterns: ["*.log", "*.log.*"],
    max_depth: 1,
    min_age_s: 0,
    interval_s: 300,
    timeout_s: 30,
    limits: { ...noLimits, largest_bytes: 500 * MB, growth_bytes: 200 * MB },
    enabled: true,
    created_at: now() - 12 * DAY,
    updated_at: now() - 12 * DAY,
  },
  {
    id: 3,
    name: "核心转储",
    agents: [],
    path: "/var/lib/systemd/coredump",
    patterns: [],
    max_depth: 0,
    min_age_s: 0,
    interval_s: 900,
    timeout_s: 30,
    limits: { ...noLimits, file_count: 0 },
    enabled: true,
    created_at: now() - 5 * DAY,
    updated_at: now() - 5 * DAY,
  },
];

function hash(s: string): number {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0) / 4294967296;
}

function fileStatus(w: Omit<FileWatch, "targets">, a: Agent): FileStatus {
  const base = { watch_id: w.id, agent_id: a.id, since: now() - 3 * 3600_000, top: [], denied: 0, duration_ms: 0 };
  const f = a.host_info.features;
  if (!f?.files || !(f.file_roots ?? []).some((r) => w.path === r || w.path.startsWith(`${r}/`))) {
    const error = f?.files ? "path_not_allowed" : "rejected_by_agent";
    return {
      ...base,
      state: "error",
      growth: null,
      breaches: [],
      last: { ...emptyResult(w, a), ok: false, error },
    };
  }
  const r = hash(`${w.id}${a.id}`);
  const total = w.id === 3 ? (r > 0.85 ? 2 : 0) : Math.round((w.id === 1 ? 2.6 : 1.1) * GB * r);
  const largest = w.id === 3 ? 180 * MB * (total > 0 ? 1 : 0) : Math.round(total * (0.2 + r * 0.5));
  const files = w.id === 3 ? total : Math.round(40 + r * 900);
  const last: FileResult = {
    ...emptyResult(w, a),
    total_bytes: w.id === 3 ? largest * total : total,
    file_count: files,
    dir_count: Math.round(r * 30),
    largest_bytes: largest,
  };
  const breaches: string[] = [];
  const l = w.limits;
  if (l.total_bytes !== null && last.total_bytes > l.total_bytes) breaches.push(`总大小超过 ${l.total_bytes / GB} GB`);
  if (l.file_count !== null && last.file_count > l.file_count)
    breaches.push(`文件数 ${last.file_count} 超过 ${l.file_count}`);
  if (l.largest_bytes !== null && largest > l.largest_bytes) breaches.push(`单个文件超过 500 MB（access.log）`);
  return {
    ...base,
    state: breaches.length > 0 ? "breach" : "ok",
    last,
    growth: w.id === 2 ? Math.round(r * 260 * MB) : Math.round((r - 0.3) * 40 * MB),
    breaches,
    duration_ms: Math.round(20 + r * 400),
    top: [
      {
        path: w.id === 3 ? "core.php-fpm.1234.zst" : "nginx/access.log",
        size: largest,
        mtime: (now() - 60_000) / 1000,
      },
      { path: "syslog.1", size: Math.round(largest * 0.4), mtime: (now() - DAY) / 1000 },
      { path: "journal/system.journal", size: Math.round(largest * 0.2), mtime: (now() - 2 * DAY) / 1000 },
    ].filter((x) => x.size > 0),
  };
}

function emptyResult(w: { id: number }, a: Agent): FileResult {
  return {
    watch_id: w.id,
    agent_id: a.id,
    ts: now() - Math.round(hash(a.id) * 280_000),
    ok: true,
    total_bytes: 0,
    file_count: 0,
    dir_count: 0,
    largest_bytes: 0,
    truncated: false,
    error: "",
  };
}

function fileViews(agents: Agent[]): FileWatch[] {
  return watches.map((w) => ({
    ...w,
    targets: agents
      .filter((a) => w.agents.length === 0 || w.agents.includes(a.id))
      .map((a) => ({
        ...fileStatus(w, a),
        agent_name: a.name,
        online: a.state.online,
        features: a.host_info.features!,
      })),
  }));
}

let procConfig: ProcessConfig = {
  enabled: true,
  agents: [],
  interval_s: 60,
  auto_baseline: true,
  detect_new: true,
  detect_temp: true,
  detect_deleted: true,
  temp_dirs: ["/tmp/", "/var/tmp/", "/dev/shm/", "/run/shm/", "C:/Windows/Temp/", "*/AppData/Local/Temp/"],
  cpu_percent: 90,
  mem_percent: 30,
  sustain: 3,
};

const programs: [string, string, string, number, number][] = [
  ["systemd", "/usr/lib/systemd/systemd", "root", 0.2, 12 * MB],
  ["sshd", "/usr/sbin/sshd", "root", 0.1, 8 * MB],
  ["nginx", "/usr/sbin/nginx", "www-data", 3.5, 64 * MB],
  ["php-fpm8.2", "/usr/sbin/php-fpm8.2", "www-data", 12, 420 * MB],
  ["mysqld", "/usr/sbin/mysqld", "mysql", 8, 1.6 * GB],
  ["containerd", "/usr/bin/containerd", "root", 0.8, 48 * MB],
  ["cron", "/usr/sbin/cron", "root", 0, 3 * MB],
  ["rsyslogd", "/usr/sbin/rsyslogd", "syslog", 0.1, 6 * MB],
  ["acagent", "/usr/local/bin/acagent", "acagent", 0.3, 18 * MB],
];

function snapshotFor(a: Agent): ProcessSnapshot {
  const groups: ProcessGroup[] = programs.map(([name, exe, user, cpu, rss], i) => ({
    key: `${exe}\n${user}`,
    name,
    exe,
    exe_deleted: false,
    user,
    count: name === "php-fpm8.2" ? 9 : name === "nginx" ? 4 : 1,
    cpu: cpu * (0.6 + hash(a.id + name) * 0.8),
    rss,
    mem_pct: (rss / a.host_info.mem_total) * 100,
    pid: 300 + i * 97,
    ppid: 1,
    parent: "systemd",
    start: now() - (10 - i) * DAY,
    cmdline: a.host_info.features?.process_cmdline ? `${exe} -c /etc/${name}.conf` : "",
    allowed: true,
    flags: [],
  }));
  for (const e of events.filter((x) => x.agent_id === a.id && x.active)) {
    const existing = groups.find((g) => g.key === e.key);
    if (existing) {
      existing.flags.push(e.kind);
      existing.cpu = Math.max(existing.cpu, e.value);
      continue;
    }
    groups.unshift({
      key: e.key,
      name: e.name,
      exe: e.exe,
      exe_deleted: e.kind === "deleted_exe",
      user: e.user,
      count: 1,
      cpu: e.kind === "high_cpu" ? e.value : 180,
      rss: 90 * MB,
      mem_pct: (90 * MB * 100) / a.host_info.mem_total,
      pid: e.pid,
      ppid: 1,
      parent: e.parent,
      start: e.first_seen,
      cmdline: e.cmdline,
      allowed: false,
      flags: [e.kind],
    });
  }
  groups.sort((x, y) => y.cpu - x.cpu);
  return {
    agent_id: a.id,
    ts: now() - 20_000,
    total: groups.reduce((n, g) => n + g.count, 0),
    truncated: false,
    groups,
  };
}

let events: ProcessEvent[] = [];
let rules: ProcessRule[] = [];
const baselines: Record<string, number> = {};

function seed(agents: Agent[]) {
  if (rules.length > 0 || events.length > 0) return;
  const enabled = agents.filter((a) => a.host_info.features?.processes);
  for (const a of enabled) {
    baselines[a.id] = now() - 9 * DAY;
    for (const [, exe, user] of programs) {
      rules.push({
        id: nextId++,
        agent_id: a.id,
        pattern: exe,
        user,
        note: "",
        source: "snapshot",
        created_at: baselines[a.id],
      });
    }
  }
  rules.push({
    id: nextId++,
    agent_id: "",
    pattern: "/usr/lib/jvm/**",
    user: "",
    note: "Java 应用",
    source: "manual",
    created_at: now() - 6 * DAY,
  });
  const ev = (a: Agent | undefined, e: Partial<ProcessEvent>) =>
    a &&
    events.push({
      id: nextId++,
      agent_id: a.id,
      kind: "new",
      key: `${e.exe}\n${e.user}`,
      name: "",
      exe: "",
      user: "root",
      pid: 4000 + events.length,
      parent: "bash",
      cmdline: "",
      value: 0,
      first_seen: now() - 3600_000,
      last_seen: now(),
      active: true,
      handled_at: 0,
      ...e,
    } as ProcessEvent);
  ev(enabled[1], {
    kind: "temp_exec",
    name: "kdevtmpfsi",
    exe: "/tmp/.ICE-unix/kdevtmpfsi",
    user: "www-data",
    parent: "php-fpm8.2",
    first_seen: now() - 42 * 60_000,
  });
  ev(enabled[2], {
    kind: "new",
    name: "frpc",
    exe: "/usr/local/bin/frpc",
    user: "root",
    first_seen: now() - 5 * 3600_000,
  });
  ev(enabled[2], {
    kind: "high_cpu",
    name: "java",
    exe: "/usr/lib/jvm/java-21/bin/java",
    user: "app",
    value: 340,
    first_seen: now() - 18 * 60_000,
  });
  ev(enabled[0], {
    kind: "deleted_exe",
    name: "dbus-daemon",
    exe: "/usr/bin/dbus-daemon",
    user: "root",
    active: false,
    last_seen: now() - 2 * DAY,
    first_seen: now() - 3 * DAY,
    handled_at: now() - 2 * DAY,
  });
  ev(enabled[3], {
    kind: "high_mem",
    name: "mysqld",
    exe: "/usr/sbin/mysqld",
    user: "mysql",
    value: 41,
    active: false,
    first_seen: now() - DAY,
    last_seen: now() - DAY + 3600_000,
  });
}

function hosts(agents: Agent[]): ProcessHost[] {
  return agents.map((a) => {
    const covered = procConfig.enabled && (procConfig.agents.length === 0 || procConfig.agents.includes(a.id));
    const on = !!a.host_info.features?.processes && covered && a.state.online;
    const snap = on ? snapshotFor(a) : null;
    const mine = events.filter((e) => e.agent_id === a.id);
    return {
      agent_id: a.id,
      agent_name: a.name,
      online: a.state.online,
      features: a.host_info.features!,
      covered,
      last_report: snap?.ts ?? 0,
      total: snap?.total ?? 0,
      groups: snap?.groups.length ?? 0,
      baseline_at: baselines[a.id] ?? 0,
      rules: rules.filter((r) => r.agent_id === a.id).length,
      suspicious: mine.filter((e) => ["new", "temp_exec", "deleted_exe"].includes(e.kind) && !e.handled_at).length,
      high_usage: mine.filter((e) => !["new", "temp_exec", "deleted_exe"].includes(e.kind) && e.active).length,
    };
  });
}

export function deepCounts(agents: Agent[]) {
  seed(agents);
  return {
    files_total: watches.length,
    files_breach: fileViews(agents).reduce((n, w) => n + w.targets.filter((t) => t.state === "breach").length, 0),
    process_alerts: hosts(agents).reduce((n, h) => n + h.suspicious, 0),
  };
}

export function deepRoute(method: string, url: URL, body: unknown, agents: Agent[]): unknown {
  seed(agents);
  const p = url.pathname;
  let r: RegExpMatchArray | null;

  if (p === "/api/files") {
    if (method === "POST") {
      const w = { ...(body as FileWatch), id: nextId++, created_at: now(), updated_at: now() };
      watches.push(w);
      return w;
    }
    return fileViews(agents);
  }
  if ((r = p.match(/^\/api\/files\/(\d+)\/results$/))) {
    const w = fileViews(agents).find((x) => x.id === Number(r![1]));
    const t = w?.targets.find((x) => x.agent_id === url.searchParams.get("agent"));
    if (!t?.last?.ok) return [];
    const span = { "24h": DAY, "7d": 7 * DAY, "30d": 30 * DAY }[url.searchParams.get("range") ?? "24h"] ?? DAY;
    return Array.from({ length: 96 }, (_, i) => {
      const k = i / 95;
      return {
        ...t.last!,
        ts: now() - span * (1 - k),
        total_bytes: Math.round(t.last!.total_bytes * (0.55 + 0.45 * k) + Math.sin(i / 4) * 20 * MB),
        largest_bytes: Math.round(t.last!.largest_bytes * (0.4 + 0.6 * k)),
      };
    });
  }
  if ((r = p.match(/^\/api\/files\/(\d+)$/))) {
    const i = watches.findIndex((x) => x.id === Number(r![1]));
    if (method === "DELETE") return void watches.splice(i, 1);
    watches[i] = { ...watches[i], ...(body as FileWatch), id: watches[i].id, updated_at: now() };
    return watches[i];
  }

  if (p === "/api/processes/config") {
    if (method === "PUT") procConfig = { ...procConfig, ...(body as ProcessConfig) };
    return procConfig;
  }
  if (p === "/api/processes/hosts") return hosts(agents);
  if ((r = p.match(/^\/api\/processes\/hosts\/([^/]+)\/baseline$/))) {
    const a = agents.find((x) => x.id === r![1]);
    if (!a) throw new ApiError(404, "not found");
    baselines[a.id] = now();
    return { rules: rules.filter((x) => x.agent_id === a.id).length };
  }
  if ((r = p.match(/^\/api\/processes\/hosts\/([^/]+)$/))) {
    const a = agents.find((x) => x.id === r![1]);
    if (!a?.host_info.features?.processes || !a.state.online) throw new ApiError(404, "该主机还没有上报进程列表");
    return snapshotFor(a);
  }
  if (p === "/api/processes/whitelist") {
    if (method === "POST") {
      const rule = { ...(body as ProcessRule), id: nextId++, source: "manual" as const, created_at: now() };
      rules.push(rule);
      return rule;
    }
    return rules;
  }
  if ((r = p.match(/^\/api\/processes\/whitelist\/(\d+)$/))) {
    rules = rules.filter((x) => x.id !== Number(r![1]));
    return undefined;
  }
  if (p === "/api/processes/events") {
    const agent = url.searchParams.get("agent");
    return [...events].filter((e) => !agent || e.agent_id === agent).sort((x, y) => y.last_seen - x.last_seen);
  }
  if (p === "/api/processes/events/handle") {
    const b = body as { agent_id: string; ids: number[] };
    events = events.map((e) =>
      !e.handled_at && (b.ids.length === 0 ? !b.agent_id || e.agent_id === b.agent_id : b.ids.includes(e.id))
        ? { ...e, handled_at: now() }
        : e,
    );
    return undefined;
  }
  if ((r = p.match(/^\/api\/processes\/events\/(\d+)\/allow$/))) {
    const e = events.find((x) => x.id === Number(r![1]));
    if (e) {
      const all = (body as { all_hosts: boolean }).all_hosts;
      rules.push({
        id: nextId++,
        agent_id: all ? "" : e.agent_id,
        pattern: e.exe || e.name,
        user: e.user,
        note: "从进程记录加入",
        source: "manual",
        created_at: now(),
      });
      e.handled_at = now();
    }
    return undefined;
  }
  return NOT_HANDLED;
}
