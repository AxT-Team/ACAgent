import {
  Activity,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BellRing,
  Cpu,
  Gauge,
  HardDrive,
  MemoryStick,
  Plus,
  Server,
  SlidersHorizontal,
  Timer,
} from "lucide-react";
import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { Agent, AlertEvent, AlertKind, Monitor, Overview } from "../api/types";
import { useToast } from "../components/feedback/Toast";
import { Beats, type Beat } from "../components/ui/Beats";
import { Empty } from "../components/ui/Empty";
import { Flag } from "../components/ui/Flag";
import { OsIcon } from "../components/ui/Glyphs";
import { Sparkline } from "../components/ui/Sparkline";
import { StatusIcon } from "../components/ui/StatusIcon";
import { useApi } from "../hooks/useApi";
import { useAuth } from "../hooks/useAuth";
import { mergeAgents, useLive } from "../hooks/useLive";
import { PHONE, useMediaQuery } from "../hooks/useMediaQuery";
import { usePref } from "../hooks/usePref";
import { ago, bytes, greeting, pct, rate, splitRate, uptimePct } from "../lib/format";
import { monitorTypeMeta } from "../lib/monitorTypes";
import {
  loadColumnMeta,
  normalizeOverviewPrefs,
  svcColumnMeta,
  type LoadColumn,
  type OverviewPrefs,
  type TileKey,
} from "../lib/overviewPrefs";
import { beatsOf, monitorKind } from "../lib/status";
import { OverviewCustomize, type CustomizeTab } from "./OverviewCustomize";

const HOST_KINDS: AlertKind[] = ["offline", "cpu", "mem", "disk", "load"];

// combineBeats folds every monitor's recent results into one strip: a slot
// is green only if every monitor that has a result there succeeded.
function combineBeats(list: Monitor[], size = 40): Beat[] {
  const out: Beat[] = [];
  for (let i = 1; i <= size; i++) {
    let seen = 0;
    let failed = 0;
    for (const m of list) {
      const r = m.recent[m.recent.length - i];
      if (r) {
        seen++;
        if (!r.ok) {
          failed++;
        }
      }
    }
    if (seen === 0) {
      break;
    }
    out.unshift({ ok: failed === 0, tip: failed > 0 ? `${failed} 项失败` : `${seen} 项正常` });
  }
  return out;
}

// useSeries samples a value every few seconds into a rolling window, used
// for the live trend lines in the headline tiles.
function useSeries(value: number, size = 40, everyMs = 2000): number[] {
  const latest = useRef(value);
  latest.current = value;
  const [series, setSeries] = useState<number[]>([]);
  useEffect(() => {
    const push = () => setSeries((s) => [...s, latest.current].slice(-size));
    push();
    const t = window.setInterval(push, everyMs);
    return () => window.clearInterval(t);
  }, [size, everyMs]);
  return series;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const level = (v: number) => (v >= 90 ? "hot" : v >= 75 ? "warm" : "");

interface TileProps {
  to?: string;
  icon: typeof Cpu;
  label: string;
  value: ReactNode;
  unit?: string;
  visual: ReactNode;
  foot: ReactNode;
  tone?: "ok" | "bad";
}

// Tile is a borderless headline block; its icon sits as a large faint
// watermark in the bottom-right corner.
function Tile({ to, icon: Icon, label, value, unit, visual, foot, tone }: TileProps) {
  const body = (
    <>
      <Icon className="tile-mark" size={132} strokeWidth={1.1} aria-hidden />
      <div className="tile-label">
        {label}
        {tone && <i className={`tile-tone ${tone}`} />}
      </div>
      <div className="tile-value">
        {value}
        {unit && <span className="tile-unit">{unit}</span>}
      </div>
      <div className="tile-visual">{visual}</div>
      <div className="tile-foot">{foot}</div>
    </>
  );
  return to ? (
    <Link to={to} className="tile">
      {body}
    </Link>
  ) : (
    <div className="tile">{body}</div>
  );
}

// HostBars draws one bar per host, height = value, grey for offline hosts.
function HostBars({ hosts, value, label }: { hosts: Agent[]; value: (a: Agent) => number; label: string }) {
  return (
    <div className="host-bars">
      {hosts.map((a) => {
        const v = a.state.online && a.state.latest ? value(a) : 0;
        return (
          <span
            key={a.id}
            className={a.state.online ? level(v) : "off"}
            style={{ height: a.state.online ? `${Math.max(12, Math.min(100, v))}%` : "12%" }}
            data-tip={a.state.online ? `${a.name}  ${label} ${v.toFixed(0)}%` : `${a.name}  离线`}
          />
        );
      })}
    </div>
  );
}

// EventBars buckets the last 24 hours of alert events per hour.
function EventBars({ events }: { events: AlertEvent[] }) {
  const now = Date.now();
  const bins = Array.from({ length: 24 }, () => ({ n: 0, firing: false }));
  for (const e of events) {
    const h = Math.floor((now - e.started_at) / 3600_000);
    if (h >= 0 && h < 24) {
      const b = bins[23 - h];
      b.n++;
      b.firing ||= e.state === "firing";
    }
  }
  const max = Math.max(1, ...bins.map((b) => b.n));
  return (
    <div className="host-bars ev">
      {bins.map((b, i) => (
        <span
          key={i}
          className={b.n === 0 ? "off" : b.firing ? "hot" : "warm"}
          style={{ height: b.n === 0 ? "12%" : `${Math.max(30, (b.n / max) * 100)}%` }}
          data-tip={b.n ? `${23 - i === 0 ? "最近 1 小时" : `${23 - i} 小时前`}  ${b.n} 条` : undefined}
        />
      ))}
    </div>
  );
}

interface SectionHeadProps {
  title: string;
  sub?: string;
  to?: string;
  link?: string;
  onCustomize?: () => void;
}

function SectionHead({ title, sub, to, link, onCustomize }: SectionHeadProps) {
  return (
    <div className="sec-head">
      <div>
        <h2 className="sec-title">{title}</h2>
        {sub && <div className="sec-sub">{sub}</div>}
      </div>
      <div className="sec-tools">
        {onCustomize && (
          <button type="button" className="sec-tool" onClick={onCustomize} data-tip="自定义" aria-label="自定义">
            <SlidersHorizontal size={14} />
          </button>
        )}
        {to && (
          <Link to={to} className="sec-link">
            {link}
            <ArrowRight size={13} />
          </Link>
        )}
      </div>
    </div>
  );
}

const loadSortLabel = { cpu: "CPU", mem: "内存", disk: "磁盘", net: "网络", name: "名称" };
const svcSortLabel = { status: "故障优先", name: "按名称", uptime: "可用率最低优先", latency: "延迟最高优先" };

export function OverviewPage() {
  const { user } = useAuth();
  const toast = useToast();
  const live = useLive();
  const overview = useApi<Overview>("/api/overview", 10000);
  const agents = useApi<Agent[]>("/api/agents", 30000);
  const monitors = useApi<Monitor[]>("/api/monitors", 20000);
  const [prefs, savePrefs] = usePref<OverviewPrefs>("overview", normalizeOverviewPrefs);
  const [customize, setCustomize] = useState<CustomizeTab | null>(null);

  const hosts = mergeAgents(agents.data, live);
  const online = hosts.filter((a) => a.state.online && a.state.latest);
  const offline = hosts.filter((a) => !a.state.online);
  const netIn = online.reduce((s, a) => s + (a.state.latest?.net_in ?? 0), 0);
  const netOut = online.reduce((s, a) => s + (a.state.latest?.net_out ?? 0), 0);
  const avgCpu = avg(online.map((a) => a.state.latest!.cpu));
  const memPct = (a: Agent) => pct(a.state.latest?.mem_used, a.host_info.mem_total);
  const diskPct = (a: Agent) => pct(a.state.latest?.disk_used, a.host_info.disk_total);
  const avgMem = avg(online.map(memPct));
  const diskUsed = online.reduce((s, a) => s + (a.state.latest?.disk_used ?? 0), 0);
  const diskTotal = online.reduce((s, a) => s + a.host_info.disk_total, 0);

  const o = overview.data;
  const mons = (monitors.data ?? []).map((m) => ({ ...m, status: live.monitors[m.id] ?? m.status }));
  const measured = mons.filter((m) => m.enabled && m.uptime_24h >= 0);
  const avgUptime = measured.length > 0 ? avg(measured.map((m) => m.uptime_24h)) : -1;
  const downMons = mons.filter((m) => monitorKind(m, m.status) === "down");
  const timed = mons.filter((m) => m.type !== "push" && m.status.last?.ok);
  const avgLatency = avg(timed.map((m) => m.status.last!.latency_ms));
  const slowest = [...timed].sort((a, b) => b.status.last!.latency_ms - a.status.last!.latency_ms)[0];

  const events = o?.recent_events ?? [];
  const firing = events.filter((e) => e.state === "firing");
  const hostEvents = events.filter((e) => HOST_KINDS.includes(e.kind));
  const serviceEvents = events.filter((e) => !HOST_KINDS.includes(e.kind));

  const bwSeries = useSeries(netIn + netOut);
  const cpuSeries = useSeries(avgCpu);
  const latSeries = useSeries(avgLatency);
  const [bwValue, bwUnit] = splitRate(netIn + netOut);
  const busiest = [...online].sort((a, b) => b.state.latest!.cpu - a.state.latest!.cpu)[0];
  const fullest = [...online].sort((a, b) => memPct(b) - memPct(a))[0];

  const tiles: Record<TileKey, () => ReactNode> = {
    hosts: () => (
      <Tile
        to="/hosts"
        icon={Server}
        label="在线主机"
        tone={offline.length ? "bad" : "ok"}
        value={online.length}
        unit={`/ ${hosts.length}`}
        visual={<HostBars hosts={hosts} value={(a) => a.state.latest!.cpu} label="CPU" />}
        foot={
          offline.length > 0 ? (
            <span className="ellipsis">
              <b>{offline.map((a) => a.name).join("、")}</b> 离线
            </span>
          ) : (
            "全部在线"
          )
        }
      />
    ),
    uptime: () => (
      <Tile
        to="/monitors"
        icon={Activity}
        label="24 小时可用率"
        tone={downMons.length ? "bad" : "ok"}
        value={avgUptime < 0 ? "—" : (avgUptime * 100).toFixed(2)}
        unit={avgUptime < 0 ? undefined : "%"}
        visual={<Beats items={combineBeats(mons)} size={40} fill />}
        foot={
          downMons.length > 0 ? (
            <span className="ellipsis">
              <b>{downMons.map((m) => m.name).join("、")}</b> 故障
            </span>
          ) : (
            `${mons.length} 项服务全部正常`
          )
        }
      />
    ),
    cpu: () => (
      <Tile
        icon={Cpu}
        label="平均 CPU"
        value={avgCpu.toFixed(1)}
        unit="%"
        visual={<Sparkline values={cpuSeries} max={100} height={34} fluid />}
        foot={
          busiest ? (
            <span className="ellipsis">
              最忙 <b>{busiest.name}</b> {busiest.state.latest!.cpu.toFixed(0)}%
            </span>
          ) : (
            "暂无数据"
          )
        }
      />
    ),
    bandwidth: () => (
      <Tile
        icon={Gauge}
        label="实时带宽"
        value={bwValue}
        unit={bwUnit}
        visual={<Sparkline values={bwSeries} height={34} fluid />}
        foot={
          <>
            <span className="flow">
              <ArrowDown size={12} />
              {rate(netIn)}
            </span>
            <span className="flow out">
              <ArrowUp size={12} />
              {rate(netOut)}
            </span>
          </>
        }
      />
    ),
    mem: () => (
      <Tile
        to="/hosts"
        icon={MemoryStick}
        label="平均内存"
        value={avgMem.toFixed(1)}
        unit="%"
        visual={<HostBars hosts={hosts} value={memPct} label="内存" />}
        foot={
          fullest ? (
            <span className="ellipsis">
              最高 <b>{fullest.name}</b> {memPct(fullest).toFixed(0)}%
            </span>
          ) : (
            "暂无数据"
          )
        }
      />
    ),
    disk: () => (
      <Tile
        to="/hosts"
        icon={HardDrive}
        label="磁盘用量"
        value={pct(diskUsed, diskTotal).toFixed(1)}
        unit="%"
        visual={<HostBars hosts={hosts} value={diskPct} label="磁盘" />}
        foot={
          <span className="ellipsis">
            已用 <b>{bytes(diskUsed)}</b> / {bytes(diskTotal)}
          </span>
        }
      />
    ),
    alerts: () => (
      <Tile
        to="/alerts"
        icon={BellRing}
        label="触发中告警"
        tone={firing.length ? "bad" : "ok"}
        value={firing.length}
        unit="条"
        visual={<EventBars events={events} />}
        foot={firing[0] ? <span className="ellipsis">{firing[0].message}</span> : "没有触发中的告警"}
      />
    ),
    latency: () => (
      <Tile
        to="/monitors"
        icon={Timer}
        label="平均延迟"
        value={timed.length ? avgLatency.toFixed(0) : "—"}
        unit={timed.length ? "ms" : undefined}
        visual={<Sparkline values={latSeries} height={34} fluid />}
        foot={
          slowest ? (
            <span className="ellipsis">
              最慢 <b>{slowest.name}</b> {slowest.status.last!.latency_ms} ms
            </span>
          ) : (
            "暂无数据"
          )
        }
      />
    ),
  };

  const save = async (next: OverviewPrefs) => {
    try {
      await savePrefs(next);
      setCustomize(null);
      toast("概览布局已保存");
    } catch (err) {
      toast(`保存失败：${(err as Error).message}`, "error");
    }
  };

  const load = prefs.load;
  const svc = prefs.services;

  return (
    <div className="page page-wide ov">
      <div className="page-head">
        <div>
          <h1 className="page-title">
            {greeting()}，{user?.username}
          </h1>
          <p className="page-sub">
            <b>{online.length}</b> 台主机在线 · <b>{mons.length - downMons.length}</b> / {mons.length} 项服务正常
          </p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="btn btn-ghost ov-customize"
            onClick={() => setCustomize("tiles")}
            aria-label="自定义"
          >
            <SlidersHorizontal size={14} />
            <span>自定义</span>
          </button>
          <Link to="/hosts?new=1" className="btn">
            <Server size={14} />
            添加主机
          </Link>
          <Link to="/monitors?new=1" className="btn btn-primary">
            <Plus size={14} />
            新建监控
          </Link>
        </div>
      </div>

      <div className={`tiles n${prefs.tiles.length}`}>
        {prefs.tiles.map((k) => (
          <Fragment key={k}>{tiles[k]()}</Fragment>
        ))}
      </div>

      <div className="ov-row">
        <section className="ov-main">
          <SectionHead
            title="资源负载"
            sub={`按 ${loadSortLabel[load.sort]} 排序${load.hosts.length ? ` · 已选 ${load.hosts.length} 台` : ""}，颜色越深负载越高`}
            to="/hosts"
            link="全部主机"
            onCustomize={() => setCustomize("load")}
          />
          {hosts.length === 0 ? (
            <Empty
              icon={<Server size={16} />}
              title="还没有接入主机"
              hint="添加主机会生成一条安装命令，在目标服务器上执行即可接入"
              action={
                <Link to="/hosts?new=1" className="btn btn-primary">
                  添加主机
                </Link>
              }
            />
          ) : (
            <Heatmap hosts={hosts} history={live.history} prefs={load} />
          )}
        </section>

        <section className="ov-side">
          <div className="ov-fill">
            <SectionHead title="主机动态" sub="离线、资源告警与恢复" to="/alerts" link="告警中心" />
            <div className="ov-scroll">
              <EventTimeline events={hostEvents} empty="主机一切平稳" />
            </div>
          </div>
        </section>
      </div>

      <div className="ov-row">
        <section className="ov-main">
          <SectionHead
            title="服务状态"
            sub={`${svcSortLabel[svc.sort]}${svc.monitors.length ? ` · 已选 ${svc.monitors.length} 项` : ""}`}
            to="/monitors"
            link="全部服务"
            onCustomize={() => setCustomize("services")}
          />
          {mons.length === 0 ? (
            <Empty icon={<Activity size={16} />} title="暂无监控项" hint="HTTP / TCP / Ping / DNS / 证书 / 心跳" />
          ) : (
            <ServiceList monitors={mons} prefs={svc} />
          )}
        </section>

        <section className="ov-side">
          <div className="ov-fill">
            <SectionHead title="可用性动态" sub="服务故障、证书与恢复" to="/alerts" link="告警中心" />
            <div className="ov-scroll">
              <EventTimeline events={serviceEvents} empty="服务一切正常" />
            </div>
          </div>
        </section>
      </div>

      <OverviewCustomize
        tab={customize}
        prefs={prefs}
        hosts={hosts}
        monitors={mons}
        onTab={setCustomize}
        onClose={() => setCustomize(null)}
        onSave={save}
      />
    </div>
  );
}

const heatColumns: LoadColumn[] = ["cpu", "mem", "disk", "swap", "load"];

function heat(v: number): CSSProperties {
  const x = Math.max(0, Math.min(100, v));
  if (x >= 90) return { background: "color-mix(in srgb, var(--red) 24%, transparent)", color: "var(--red)" };
  if (x >= 75) return { background: "color-mix(in srgb, var(--amber) 20%, transparent)", color: "var(--amber)" };
  return {
    background: `color-mix(in srgb, var(--accent) ${(5 + (x / 100) * 22).toFixed(1)}%, transparent)`,
    color: x >= 40 ? "var(--text)" : "var(--text-2)",
  };
}

const loadTrack: Record<LoadColumn, string> = {
  cpu: "minmax(52px, 0.6fr)",
  mem: "minmax(52px, 0.6fr)",
  disk: "minmax(52px, 0.6fr)",
  swap: "minmax(52px, 0.6fr)",
  load: "minmax(52px, 0.6fr)",
  net: "minmax(110px, 1fr)",
  tcp: "minmax(64px, 0.6fr)",
  trend: "104px",
};

function Heatmap({
  hosts,
  history,
  prefs,
}: {
  hosts: Agent[];
  history: Record<string, number[]>;
  prefs: OverviewPrefs["load"];
}) {
  const navigate = useNavigate();
  const phone = useMediaQuery(PHONE);
  // a phone has room for the host name and three compact heat cells
  const phoneCols = prefs.columns.filter((c) => heatColumns.includes(c)).slice(0, 3);
  const cols = phone ? (phoneCols.length ? phoneCols : (["cpu", "mem", "disk"] as LoadColumn[])) : prefs.columns;
  const template = {
    gridTemplateColumns: phone
      ? ["minmax(0, 1fr)", ...cols.map(() => "44px")].join(" ")
      : ["minmax(150px, 1.6fr)", ...cols.map((c) => loadTrack[c])].join(" "),
  };
  const net = (a: Agent) => (a.state.latest ? a.state.latest.net_in + a.state.latest.net_out : 0);
  const sortValue = (a: Agent): number => {
    const l = a.state.latest;
    if (!l) return -1;
    switch (prefs.sort) {
      case "mem":
        return pct(l.mem_used, a.host_info.mem_total);
      case "disk":
        return pct(l.disk_used, a.host_info.disk_total);
      case "net":
        return net(a);
      default:
        return l.cpu;
    }
  };
  const picked = prefs.hosts.length ? hosts.filter((a) => prefs.hosts.includes(a.id)) : hosts;
  const sorted = [...picked].sort((a, b) => {
    if (a.state.online !== b.state.online) return a.state.online ? -1 : 1;
    if (prefs.sort === "name") return a.name.localeCompare(b.name);
    return sortValue(b) - sortValue(a);
  });
  const rows = prefs.limit ? sorted.slice(0, prefs.limit) : sorted;
  const hidden = sorted.length - rows.length;
  const maxNet = Math.max(1, ...rows.map(net));

  const cell = (a: Agent, c: LoadColumn) => {
    const l = a.state.latest!;
    const info = a.host_info;
    switch (c) {
      case "cpu":
        return (
          <span key={c} className="hm-cell" style={heat(l.cpu)}>
            {l.cpu.toFixed(0)}
          </span>
        );
      case "mem":
      case "disk": {
        const v = c === "mem" ? pct(l.mem_used, info.mem_total) : pct(l.disk_used, info.disk_total);
        return (
          <span key={c} className="hm-cell" style={heat(v)}>
            {v.toFixed(0)}
          </span>
        );
      }
      case "swap":
        return info.swap_total > 0 ? (
          <span key={c} className="hm-cell" style={heat(pct(l.swap_used, info.swap_total))}>
            {pct(l.swap_used, info.swap_total).toFixed(0)}
          </span>
        ) : (
          <span key={c} className="hm-cell none">
            —
          </span>
        );
      case "load":
        return (
          <span
            key={c}
            className="hm-cell"
            style={heat((l.load1 / Math.max(1, info.cpu_cores)) * 100)}
            data-tip={`${info.cpu_cores} 核`}
          >
            {l.load1.toFixed(2)}
          </span>
        );
      case "net":
        return (
          <span key={c} className="hm-net" data-tip={`↓ ${rate(l.net_in)}\n↑ ${rate(l.net_out)}`}>
            <span className="hm-bar">
              <i style={{ width: `${(net(a) / maxNet) * 100}%` }} />
            </span>
            <span className="mono">{rate(net(a))}</span>
          </span>
        );
      case "tcp":
        return (
          <span key={c} className="hm-num mono">
            {l.tcp.toLocaleString()}
          </span>
        );
      case "trend":
        return (
          <span key={c} className="hm-spark">
            <Sparkline values={history[a.id] ?? []} max={100} width={96} height={22} />
          </span>
        );
    }
  };

  return (
    <div className="heatmap">
      <div className="hm-row hm-head" style={template}>
        <span>主机</span>
        {cols.map((c) => (
          <span key={c} className={heatColumns.includes(c) || c === "tcp" ? "center" : ""}>
            {c === "load" ? "负载 1m" : loadColumnMeta[c]}
          </span>
        ))}
      </div>
      {rows.map((a) => {
        const l = a.state.latest;
        const info = a.host_info;
        return (
          <div
            key={a.id}
            className={`hm-row ${a.state.online ? "" : "off"}`}
            style={template}
            role="link"
            tabIndex={0}
            onClick={() => navigate(`/hosts/${a.id}`)}
            onKeyDown={(e) => e.key === "Enter" && navigate(`/hosts/${a.id}`)}
          >
            <span className="hm-host">
              <OsIcon os={info.os} platform={info.platform} size={15} />
              <span className="ellipsis">{a.name}</span>
              {a.group && (
                <span className="hm-group" data-tip={a.group}>
                  <Flag region={a.group} size={11} />
                </span>
              )}
            </span>
            {a.state.online && l ? (
              cols.map((c) => cell(a, c))
            ) : (
              <span className="hm-offline">
                <StatusIcon state="offline" size={12} />
                离线 · {ago(a.state.last_seen || a.last_seen_at)}
              </span>
            )}
          </div>
        );
      })}
      {hidden > 0 && (
        <Link to="/hosts" className="ov-more">
          还有 {hidden} 台主机
          <ArrowRight size={13} />
        </Link>
      )}
    </div>
  );
}

const svcTrack = { beats: "minmax(140px, 1.4fr)", uptime: "72px", uptime7d: "72px", latency: "64px" };
const stateOrder = { down: 0, pending: 1, up: 2, paused: 3 } as Record<string, number>;

function ServiceList({ monitors, prefs }: { monitors: Monitor[]; prefs: OverviewPrefs["services"] }) {
  const phone = useMediaQuery(PHONE);
  // the beat strip needs width a phone does not have; keep two numbers
  const phoneCols = prefs.columns.filter((c) => c !== "beats").slice(0, 2);
  const cols = phone ? (phoneCols.length ? phoneCols : (["uptime"] as typeof prefs.columns)) : prefs.columns;
  const template = { gridTemplateColumns: ["30px minmax(0, 1fr)", ...cols.map((c) => svcTrack[c])].join(" ") };
  const picked = prefs.monitors.length ? monitors.filter((m) => prefs.monitors.includes(m.id)) : monitors;
  const latency = (m: Monitor) => (m.status.last?.ok && m.type !== "push" ? m.status.last.latency_ms : -1);
  const sorted = [...picked].sort((a, b) => {
    switch (prefs.sort) {
      case "name":
        return a.name.localeCompare(b.name);
      case "uptime":
        return (a.uptime_24h < 0 ? 2 : a.uptime_24h) - (b.uptime_24h < 0 ? 2 : b.uptime_24h);
      case "latency":
        return latency(b) - latency(a);
      default:
        return (stateOrder[monitorKind(a, a.status)] ?? 9) - (stateOrder[monitorKind(b, b.status)] ?? 9);
    }
  });
  const rows = prefs.limit ? sorted.slice(0, prefs.limit) : sorted;
  const hidden = sorted.length - rows.length;

  return (
    <div className="sv-list">
      <div className="sv-row sv-head" style={template}>
        <span />
        <span>服务</span>
        {cols.map((c) => (
          <span key={c} className={c === "beats" ? "" : "right"}>
            {c === "beats" ? "最近检查" : c === "uptime" ? "24h" : c === "uptime7d" ? "7d" : svcColumnMeta[c]}
          </span>
        ))}
      </div>
      {rows.map((m) => {
        const T = monitorTypeMeta[m.type];
        const kind = monitorKind(m, m.status);
        return (
          <Link key={m.id} to={`/monitors?q=${encodeURIComponent(m.name)}`} className="sv-row" style={template}>
            <span className={`sv-type ${kind}`}>
              <T.icon size={14} />
            </span>
            <span className="sv-name">
              <span className="ellipsis">{m.name}</span>
              <span className="sv-kind">{T.label}</span>
            </span>
            {cols.map((c) => {
              switch (c) {
                case "beats":
                  return <Beats key={c} items={beatsOf(m.recent)} size={30} fill />;
                case "uptime":
                  return (
                    <span key={c} className={`sv-num ${m.uptime_24h >= 0 && m.uptime_24h < 0.99 ? "bad" : ""}`}>
                      {uptimePct(m.uptime_24h)}
                    </span>
                  );
                case "uptime7d":
                  return (
                    <span key={c} className="sv-num">
                      {uptimePct(m.uptime_7d)}
                    </span>
                  );
                case "latency":
                  return (
                    <span key={c} className="sv-num muted">
                      {latency(m) >= 0 ? `${latency(m)} ms` : "—"}
                    </span>
                  );
              }
            })}
          </Link>
        );
      })}
      {hidden > 0 && (
        <Link to="/monitors" className="ov-more">
          还有 {hidden} 项服务
          <ArrowRight size={13} />
        </Link>
      )}
    </div>
  );
}

export function EventTimeline({ events, empty = "还没有告警事件" }: { events: AlertEvent[]; empty?: string }) {
  if (events.length === 0) {
    return <Empty icon={<BellRing size={16} />} title="一切安静" hint={empty} />;
  }
  return (
    <div className="timeline">
      {events.map((e) => (
        <div className={`tl-item ${e.state}`} key={e.id}>
          <div className="tl-icon">
            <StatusIcon state={e.state === "firing" ? "down" : "up"} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="tl-title">{e.message}</div>
            <div className="tl-meta">
              {e.rule_name} · {ago(e.started_at)}
              {e.state === "resolved" && ` · 已恢复`}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
