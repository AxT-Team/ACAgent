import { t } from "../i18n";
// Overview layout preferences. Stored server-side per user under the
// "overview" key; normalize() keeps old or hand-edited documents usable.

export const tileKeys = ["hosts", "uptime", "cpu", "bandwidth", "mem", "disk", "alerts", "latency"] as const;
export type TileKey = (typeof tileKeys)[number];

export const tileMeta: Record<TileKey, { label: string; hint: string }> = {
  hosts: { label: t("在线主机"), hint: t("在线数量与每台主机的 CPU 柱") },
  uptime: { label: t("24 小时可用率"), hint: t("全部服务的平均可用率与心跳") },
  cpu: { label: t("平均 CPU"), hint: t("在线主机平均 CPU 与实时趋势") },
  bandwidth: { label: t("实时带宽"), hint: t("全部主机上下行合计") },
  mem: { label: t("平均内存"), hint: t("在线主机平均内存占用") },
  disk: { label: t("磁盘用量"), hint: t("全部主机磁盘已用 / 总量") },
  alerts: { label: t("触发中告警"), hint: t("当前未恢复的告警数量") },
  latency: { label: t("平均延迟"), hint: t("最近一次成功检查的平均响应时间") },
};

export const loadColumns = ["cpu", "mem", "disk", "swap", "load", "net", "tcp"] as const;
export type LoadColumn = (typeof loadColumns)[number];

export const loadColumnMeta: Record<LoadColumn, string> = {
  cpu: "CPU",
  mem: t("内存"),
  disk: t("磁盘"),
  swap: "Swap",
  load: t("负载"),
  net: t("网络"),
  tcp: t("TCP 连接"),
};

export const loadSorts = ["cpu", "mem", "disk", "net", "name"] as const;
export type LoadSort = (typeof loadSorts)[number];

export const svcColumns = ["beats", "uptime", "uptime7d", "latency"] as const;
export type SvcColumn = (typeof svcColumns)[number];

export const svcColumnMeta: Record<SvcColumn, string> = {
  beats: t("检查记录"),
  uptime: t("24h 可用率"),
  uptime7d: t("7d 可用率"),
  latency: t("延迟"),
};

export const svcSorts = ["status", "name", "uptime", "latency"] as const;
export type SvcSort = (typeof svcSorts)[number];

export interface OverviewPrefs {
  tiles: TileKey[];
  load: {
    columns: LoadColumn[];
    sort: LoadSort;
    hosts: string[]; // empty: every host
    limit: number; // 0: no limit
  };
  services: {
    columns: SvcColumn[];
    sort: SvcSort;
    monitors: number[]; // empty: every monitor
    limit: number;
  };
}

export const MAX_TILES = 4;

export const defaultOverviewPrefs: OverviewPrefs = {
  tiles: ["hosts", "uptime", "cpu", "bandwidth"],
  load: { columns: ["cpu", "mem", "disk", "load", "net"], sort: "cpu", hosts: [], limit: 0 },
  services: { columns: ["beats", "uptime", "latency"], sort: "status", monitors: [], limit: 8 },
};

function pick<T extends string>(allowed: readonly T[], raw: unknown, fallback: T[]): T[] {
  if (!Array.isArray(raw)) {
    return fallback;
  }
  const out = [...new Set(raw.filter((x): x is T => allowed.includes(x as T)))];
  return out.length > 0 ? out : fallback;
}

function one<T extends string>(allowed: readonly T[], raw: unknown, fallback: T): T {
  return allowed.includes(raw as T) ? (raw as T) : fallback;
}

function limit(raw: unknown, fallback: number): number {
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= 100 ? raw : fallback;
}

// keep column order stable regardless of the order they were toggled in
export function ordered<T extends string>(all: readonly T[], picked: T[]): T[] {
  return all.filter((x) => picked.includes(x));
}

export function normalizeOverviewPrefs(raw: unknown): OverviewPrefs {
  const d = defaultOverviewPrefs;
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  const load = r.load ?? {};
  const svc = r.services ?? {};
  return {
    tiles: pick(tileKeys, r.tiles, d.tiles).slice(0, MAX_TILES),
    load: {
      columns: ordered(loadColumns, pick(loadColumns, load.columns, d.load.columns)),
      sort: one(loadSorts, load.sort, d.load.sort),
      hosts: Array.isArray(load.hosts) ? load.hosts.filter((x): x is string => typeof x === "string") : [],
      limit: limit(load.limit, d.load.limit),
    },
    services: {
      columns: ordered(svcColumns, pick(svcColumns, svc.columns, d.services.columns)),
      sort: one(svcSorts, svc.sort, d.services.sort),
      monitors: Array.isArray(svc.monitors) ? svc.monitors.filter((x): x is number => typeof x === "number") : [],
      limit: limit(svc.limit, d.services.limit),
    },
  };
}
