import {
  Activity,
  ArrowLeft,
  ChevronRight,
  CircuitBoard,
  Cpu,
  FolderSearch,
  Gauge,
  HardDrive,
  KeyRound,
  MemoryStick,
  Network,
  Pencil,
  ScanEye,
  Server,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import type { Agent, AgentCredentials, FileWatch, MetricPoint, ProcessHost } from "../api/types";
import { ChartLegend, MetricChart, chartColors, type Series } from "../components/charts/MetricChart";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { Card } from "../components/ui/Card";
import { Field, Segmented } from "../components/ui/Field";
import { Flag } from "../components/ui/Flag";
import { OsIcon } from "../components/ui/Glyphs";
import { Modal } from "../components/ui/Modal";
import { Progress, Track } from "../components/ui/Progress";
import { StatCard } from "../components/ui/StatCard";
import { StatusIcon } from "../components/ui/StatusIcon";
import { Switch } from "../components/ui/Switch";
import { useApi } from "../hooks/useApi";
import { useLive } from "../hooks/useLive";
import { fileStateKind, filesSnippet, processesSnippet } from "../lib/deep";
import { ago, bytes, dateTime, duration, pct, rate, splitRate } from "../lib/format";
import { Credentials } from "./Hosts";

type Range = "15m" | "1h" | "6h" | "24h" | "7d";

const ranges: { value: Range; label: string }[] = [
  { value: "15m", label: "15m" },
  { value: "1h", label: "1h" },
  { value: "6h", label: "6h" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
];

function ChartCard({ title, series, children }: { title: string; series: Series[]; children: React.ReactNode }) {
  return (
    <Card title={title} className="chart-card" actions={<ChartLegend series={series} />}>
      {children}
    </Card>
  );
}

function compactRate(n: number | undefined): [string, string] {
  const [value, unit] = splitRate(n);
  const v = Number(value);
  return [v >= 100 ? Math.round(v).toString() : value, unit];
}

export function HostDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const toast = useToast();
  const live = useLive();
  const [range, setRange] = useState<Range>("1h");
  const agent = useApi<Agent>(`/api/agents/${id}`);
  const metrics = useApi<MetricPoint[]>(`/api/agents/${id}/metrics?range=${range}`, range === "15m" ? 5000 : 30000);
  const [editing, setEditing] = useState(false);
  const [creds, setCreds] = useState<AgentCredentials | null>(null);

  // Ask the agent for 1s reports while this page is open.
  useEffect(() => {
    const boost = () => void api.post(`/api/agents/${id}/boost`).catch(() => undefined);
    boost();
    const timer = window.setInterval(boost, 50000);
    return () => window.clearInterval(timer);
  }, [id]);

  const points = useMemo(() => metrics.data ?? [], [metrics.data]);
  const times = useMemo(() => points.map((p) => p.ts), [points]);
  const charts = useMemo(
    () => ({
      cpu: [{ label: "CPU", color: chartColors.accent, values: points.map((p) => p.cpu) }],
      mem: [
        { label: "已用", color: chartColors.primary, values: points.map((p) => p.mem_used) },
        { label: "Swap", color: chartColors.muted, values: points.map((p) => p.swap_used) },
      ],
      net: [
        { label: "下行", color: chartColors.primary, values: points.map((p) => p.net_in) },
        { label: "上行", color: chartColors.accent, values: points.map((p) => p.net_out) },
      ],
      io: [
        { label: "读", color: chartColors.primary, values: points.map((p) => p.disk_read) },
        { label: "写", color: chartColors.accent, values: points.map((p) => p.disk_write) },
      ],
      conn: [
        { label: "TCP", color: chartColors.primary, values: points.map((p) => p.tcp) },
        { label: "UDP", color: chartColors.accent, values: points.map((p) => p.udp) },
      ],
    }),
    [points],
  );

  const a = agent.data;
  if (!a) {
    return <div className="page page-wide muted">{agent.error ?? "加载中…"}</div>;
  }
  const state = live.agents[a.id] ?? a.state;
  const l = state.latest;
  const info = a.host_info;
  const memPct = pct(l?.mem_used, info.mem_total);
  const diskPct = pct(l?.disk_used, info.disk_total);
  const [inValue, inUnit] = compactRate(l?.net_in);
  const [outValue, outUnit] = compactRate(l?.net_out);
  const netTotal = (l?.net_in ?? 0) + (l?.net_out ?? 0);
  const inShare = netTotal > 0 ? ((l?.net_in ?? 0) / netTotal) * 100 : 50;

  const rotate = async () => {
    const ok = await confirm({
      title: "重置 Token",
      message: "旧 Token 会立即失效，该主机上的 Agent 会断开，需要用新的配置重新安装或更新。",
      confirm: "重置",
      danger: true,
    });
    if (ok) {
      setCreds(await api.post<AgentCredentials>(`/api/agents/${id}/token`));
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: `删除 ${a.name}`,
      message:
        "主机和它的全部历史数据都会被删除，此操作无法撤销。由这台主机执行的监控会被暂停，可以在编辑时改由其他主机或面板执行后重新启用。",
      confirm: "删除",
      danger: true,
    });
    if (ok) {
      await api.del(`/api/agents/${id}`);
      toast(`已删除 ${a.name}`);
      navigate("/hosts");
    }
  };

  return (
    <div className="page page-wide">
      <Link to="/hosts" className="back-link">
        <ArrowLeft size={13} />
        主机
      </Link>
      <div className="detail-head">
        <div className="hd-ident">
          <span className={`hl-tile hd-tile ${state.online ? "" : "off"}`}>
            <OsIcon os={info.os} platform={info.platform} size={30} />
            <i className={`hl-dot ${state.online ? "on" : ""}`} />
          </span>
          <div style={{ minWidth: 0 }}>
            <h1 className="page-title ellipsis">{a.name}</h1>
            <div className="hd-meta">
              <span className={state.online ? "hi-ok" : "hi-bad"}>{state.online ? "在线" : "离线"}</span>
              {a.group ? (
                <span className="fact-inline">
                  <Flag region={a.group} size={11} />
                  {a.group}
                </span>
              ) : (
                <span>未分组</span>
              )}
              <span>{a.public ? "公开展示" : "不公开"}</span>
              {a.note && <span className="hd-note">{a.note}</span>}
            </div>
          </div>
        </div>
        <div className="page-actions admin-only">
          <button type="button" className="btn" onClick={() => setEditing(true)}>
            <Pencil size={13} />
            编辑
          </button>
          <button type="button" className="btn" onClick={rotate}>
            <KeyRound size={13} />
            重置 Token
          </button>
          <button type="button" className="btn btn-danger btn-icon" onClick={remove} title="删除主机">
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      <div className="stat-strip">
        <StatCard
          icon={<Cpu size={14} />}
          label="CPU"
          value={(l?.cpu ?? 0).toFixed(1)}
          unit="%"
          visual={<Track value={l?.cpu ?? 0} />}
          foot={`${info.cpu_cores} 核 · 1 分钟负载 ${l ? l.load1.toFixed(2) : "-"}`}
        />
        <StatCard
          icon={<MemoryStick size={14} />}
          label="内存"
          value={memPct.toFixed(1)}
          unit="%"
          visual={<Track value={memPct} />}
          foot={`${bytes(l?.mem_used)} / ${bytes(info.mem_total)}`}
        />
        <StatCard
          icon={<HardDrive size={14} />}
          label="磁盘"
          value={diskPct.toFixed(1)}
          unit="%"
          visual={<Track value={diskPct} />}
          foot={`${bytes(l?.disk_used)} / ${bytes(info.disk_total)}`}
        />
        <StatCard
          icon={<Gauge size={14} />}
          label="网络"
          value={
            <span className="net-pair">
              <span className="net-dir">
                <span className="net-dir-label">
                  <i className="in" />
                  下行
                  <span className="net-dir-unit">{inUnit}</span>
                </span>
                <span className="net-dir-value">{inValue}</span>
              </span>
              <span className="net-dir">
                <span className="net-dir-label">
                  <i className="out" />
                  上行
                  <span className="net-dir-unit">{outUnit}</span>
                </span>
                <span className="net-dir-value">{outValue}</span>
              </span>
            </span>
          }
          visual={
            <div className="split-bar" data-tip={`下行占 ${inShare.toFixed(0)}%`}>
              <span style={{ width: `${inShare}%` }} />
              <span style={{ width: `${100 - inShare}%` }} />
            </div>
          }
          foot={`累计 ↓ ${bytes(l?.net_in_total)} · ↑ ${bytes(l?.net_out_total)}`}
        />
      </div>

      <div className="hd-body">
        <div className="hd-main">
          <div className="section-head hd-range-head">
            <div className="section-title">
              历史指标
              <span className="muted">{points.length} points</span>
            </div>
            <Segmented options={ranges} value={range} onChange={setRange} />
          </div>
          <div className="chart-grid hd-charts">
            <ChartCard title="CPU 使用率" series={charts.cpu}>
              <MetricChart times={times} max={100} format={(v) => `${v.toFixed(0)}%`} series={charts.cpu} />
            </ChartCard>
            <ChartCard title="内存" series={charts.mem}>
              <MetricChart times={times} format={(v) => bytes(v, 0)} series={charts.mem} />
            </ChartCard>
            <ChartCard title="网络" series={charts.net}>
              <MetricChart times={times} format={(v) => rate(v)} series={charts.net} />
            </ChartCard>
            <ChartCard title="磁盘 IO" series={charts.io}>
              <MetricChart times={times} format={(v) => rate(v)} series={charts.io} />
            </ChartCard>
            <ChartCard title="连接数" series={charts.conn}>
              <MetricChart times={times} format={(v) => v.toFixed(0)} series={charts.conn} />
            </ChartCard>
          </div>
        </div>
        <aside className="hd-side">
          <div className="section-head">
            <div className="section-title">主机信息</div>
          </div>
          <section className="host-info" aria-label="主机信息">
            <div className="hi-group">
              <div className="hi-title">
                <Activity size={14} />
                运行
              </div>
              <dl className="hi-list">
                <dt>状态</dt>
                <dd>
                  {state.online ? (
                    <>
                      <span className="hi-ok">在线</span>
                      <span className="muted"> · {ago(state.last_seen)}上报</span>
                    </>
                  ) : (
                    <span className="hi-bad">离线 · {ago(state.last_seen || a.last_seen_at)}</span>
                  )}
                </dd>
                <dt>已运行</dt>
                <dd title={info.boot_time ? `启动于 ${dateTime(info.boot_time * 1000)}` : undefined}>
                  {duration(l?.uptime)}
                  {l && <span className="muted"> · {l.procs} 个进程</span>}
                </dd>
                <dt>负载</dt>
                <dd className="mono">
                  {l ? `${l.load1.toFixed(2)}  ${l.load5.toFixed(2)}  ${l.load15.toFixed(2)}` : "-"}
                </dd>
              </dl>
            </div>

            <div className="hi-group">
              <div className="hi-title">
                <Server size={14} />
                系统
              </div>
              <dl className="hi-list">
                <dt>系统</dt>
                <dd className="fact-inline">
                  <OsIcon os={info.os} platform={info.platform} size={13} />
                  <span className="ellipsis">
                    {[info.platform || info.os || "unknown", info.arch].filter(Boolean).join(" · ")}
                  </span>
                </dd>
                <dt>内核</dt>
                <dd className="mono" title={info.kernel}>
                  {info.kernel || "-"}
                  {info.virtualization && <span className="muted"> · {info.virtualization}</span>}
                </dd>
                <dt>Agent</dt>
                <dd className="mono">{a.version || "-"}</dd>
              </dl>
            </div>

            <div className="hi-group">
              <div className="hi-title">
                <CircuitBoard size={14} />
                硬件
              </div>
              <dl className="hi-list">
                <dt>处理器</dt>
                <dd title={info.cpu_model}>
                  {info.cpu_cores > 0 && `${info.cpu_cores} 核 · `}
                  {info.cpu_model || "-"}
                </dd>
                <dt>内存</dt>
                <dd>{bytes(info.mem_total)}</dd>
                <dt>磁盘</dt>
                <dd>{bytes(info.disk_total)}</dd>
              </dl>
            </div>

            <div className="hi-group">
              <div className="hi-title">
                <Network size={14} />
                连接
              </div>
              <dl className="hi-list">
                <dt>主机名</dt>
                <dd className="mono" title={info.hostname}>
                  {info.hostname || "-"}
                </dd>
                <dt>来源 IP</dt>
                <dd className="mono">{a.remote_ip || "-"}</dd>
                <dt>入口</dt>
                <dd className="mono" title={state.endpoint || a.endpoint}>
                  {(state.endpoint || a.endpoint || "-").replace(/^wss?:\/\//, "")}
                  {state.rtt_ms > 0 && <span className="muted"> · {state.rtt_ms} ms</span>}
                </dd>
              </dl>
            </div>
          </section>
          {l && l.disks.length > 0 && (
            <Card
              title="分区"
              className="disk-card"
              actions={<span className="mono muted small">{l.disks.length} 个挂载点</span>}
            >
              <div className="disk-list">
                {l.disks.map((d) => (
                  <Progress
                    key={d.mountpoint}
                    label={d.mountpoint}
                    value={pct(d.used, d.total)}
                    detail={`${bytes(d.used)} / ${bytes(d.total)}`}
                  />
                ))}
              </div>
            </Card>
          )}
        </aside>
      </div>

      <DeepSection agent={a} />

      {editing && (
        <EditHostModal
          agent={a}
          onClose={() => setEditing(false)}
          onSaved={() => {
            void agent.reload();
            toast("已保存");
          }}
        />
      )}
      <Modal open={creds !== null} crumb={a.name} title="新的安装凭据" onClose={() => setCreds(null)}>
        {creds && <Credentials creds={creds} />}
      </Modal>
    </div>
  );
}

// DeepSection shows the optional deep monitoring items, which the host owner
// enables in the agent's local config file.
function DeepSection({ agent }: { agent: Agent }) {
  const features = agent.host_info.features;
  const watches = useApi<FileWatch[]>("/api/files", 30000);
  const procHosts = useApi<ProcessHost[]>("/api/processes/hosts", 30000);
  const files = (watches.data ?? []).flatMap((w) =>
    w.targets.filter((t) => t.agent_id === agent.id).map((t) => ({ watch: w, target: t })),
  );
  const proc = procHosts.data?.find((h) => h.agent_id === agent.id);

  const breaches = files.filter((f) => f.target.state === "breach").length;
  const totalBytes = files.reduce((s, f) => s + (f.target.last?.ok ? f.target.last.total_bytes : 0), 0);

  return (
    <>
      <div className="section-head">
        <div className="section-title">深入监控</div>
        <span className="muted small">由主机在 Agent 配置中开启，面板不能远程开启</span>
      </div>
      <div className="chart-grid">
        <DeepPanel
          icon={<FolderSearch size={15} />}
          title="文件统计"
          on={!!features?.files}
          to={`/files?agent=${agent.id}`}
          snippet={filesSnippet}
        >
          <div className="deep-stats">
            <DeepStat label="监控项" value={files.length} />
            <DeepStat label="超限" value={breaches} bad={breaches > 0} />
            <DeepStat label="合计大小" value={files.length ? bytes(totalBytes) : "—"} />
          </div>
          <div className="deep-note">
            <span className="muted">允许统计</span>
            <span className="mono ellipsis">{(features?.file_roots ?? []).join("  ") || "—"}</span>
          </div>
          {files.length === 0 ? (
            <div className="deep-empty">还没有作用于这台主机的文件监控</div>
          ) : (
            <div className="deep-rows">
              {files.slice(0, 5).map(({ watch, target }) => (
                <div key={watch.id} className="deep-row">
                  <StatusIcon state={fileStateKind[target.state]} />
                  <div className="deep-row-main">
                    <div className="ellipsis">{watch.name}</div>
                    <div className="mono muted ellipsis">{watch.path}</div>
                  </div>
                  <span className="mono deep-row-value">{target.last?.ok ? bytes(target.last.total_bytes) : "—"}</span>
                </div>
              ))}
            </div>
          )}
        </DeepPanel>

        <DeepPanel
          icon={<ScanEye size={15} />}
          title="进程监控"
          on={!!features?.processes}
          to={`/processes?agent=${agent.id}`}
          snippet={processesSnippet}
        >
          <div className="deep-stats">
            <DeepStat label="进程" value={proc?.last_report ? proc.total : "—"} />
            <DeepStat label="可疑" value={proc?.suspicious ?? 0} bad={!!proc?.suspicious} />
            <DeepStat label="高占用" value={proc?.high_usage ?? 0} warn={!!proc?.high_usage} />
          </div>
          <dl className="deep-kv">
            <dt>最近上报</dt>
            <dd>{proc?.last_report ? ago(proc.last_report) : <span className="muted">等待上报</span>}</dd>
            <dt>白名单</dt>
            <dd>
              {proc?.rules ?? 0} 条
              {proc?.baseline_at ? <span className="muted"> · {dateTime(proc.baseline_at)} 建立快照</span> : null}
            </dd>
            <dt>命令行</dt>
            <dd>{features?.process_cmdline ? "上报，已脱敏" : <span className="muted">不上报</span>}</dd>
          </dl>
        </DeepPanel>
      </div>
    </>
  );
}

interface DeepPanelProps {
  icon: React.ReactNode;
  title: string;
  on: boolean;
  to: string;
  snippet: string;
  children: React.ReactNode;
}

function DeepPanel({ icon, title, on, to, snippet, children }: DeepPanelProps) {
  return (
    <section className={`deep-panel ${on ? "" : "off"}`}>
      <header className="deep-head">
        <span className="deep-icon">{icon}</span>
        <span className="deep-title">{title}</span>
        <span className={`deep-state ${on ? "on" : ""}`}>{on ? "已开启" : "未开启"}</span>
        {on && (
          <Link to={to} className="deep-link">
            详情
            <ChevronRight size={13} />
          </Link>
        )}
      </header>
      {on ? (
        children
      ) : (
        <div className="deep-off">
          <p>在这台主机的 /etc/acagent/config.yaml 中加入以下配置，然后重启 Agent：</p>
          <pre className="mono">{snippet}</pre>
        </div>
      )}
    </section>
  );
}

function DeepStat({
  label,
  value,
  bad,
  warn,
}: {
  label: string;
  value: React.ReactNode;
  bad?: boolean;
  warn?: boolean;
}) {
  return (
    <div className={`deep-stat ${bad ? "bad" : warn ? "warn" : ""}`}>
      <div className="deep-stat-value">{value}</div>
      <div className="deep-stat-label">{label}</div>
    </div>
  );
}

interface EditHostModalProps {
  agent: Agent;
  onClose: () => void;
  onSaved: () => void;
}

function EditHostModal({ agent, onClose, onSaved }: EditHostModalProps) {
  const [form, setForm] = useState({
    name: agent.name,
    group: agent.group,
    note: agent.note,
    public: agent.public,
  });
  const [error, setError] = useState("");

  const save = async () => {
    try {
      await api.patch(`/api/agents/${agent.id}`, form);
      onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Modal
      open
      crumb={agent.name}
      title="编辑主机"
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            保存
          </button>
        </>
      }
    >
      <div className="form">
        <Field label="名称">
          <input
            className="input"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            autoFocus
          />
        </Field>
        <Field label="分组">
          <input className="input" value={form.group} onChange={(e) => setForm({ ...form, group: e.target.value })} />
        </Field>
        <Field label="备注" full>
          <input
            className="input"
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
            placeholder="例如：主站前端、2C4G"
          />
        </Field>
        <Switch
          checked={form.public}
          onChange={(v) => setForm({ ...form, public: v })}
          label="在公开状态页展示"
          hint="只展示名称、分组和资源占用，不展示 IP 和系统信息"
        />
        {error && <div className="error-text full">{error}</div>}
      </div>
    </Modal>
  );
}
