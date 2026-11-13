import {
  ArrowLeft,
  Cpu,
  FolderSearch,
  Gauge,
  HardDrive,
  KeyRound,
  MemoryStick,
  Pencil,
  ScanEye,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import type { Agent, AgentCredentials, FileWatch, MetricPoint, ProcessHost } from "../api/types";
import { ChartLegend, MetricChart, chartColors, type Series } from "../components/charts/MetricChart";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { Badge } from "../components/ui/Badge";
import { Card } from "../components/ui/Card";
import { Field, Segmented } from "../components/ui/Field";
import { Modal } from "../components/ui/Modal";
import { Progress, Track } from "../components/ui/Progress";
import { Sparkline } from "../components/ui/Sparkline";
import { StatCard } from "../components/ui/StatCard";
import { StatusIcon } from "../components/ui/StatusIcon";
import { Switch } from "../components/ui/Switch";
import { useApi } from "../hooks/useApi";
import { useLive } from "../hooks/useLive";
import { fileStateKind } from "../lib/deep";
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
    return <div className="page muted">{agent.error ?? "加载中…"}</div>;
  }
  const state = live.agents[a.id] ?? a.state;
  const l = state.latest;
  const info = a.host_info;
  const memPct = pct(l?.mem_used, info.mem_total);
  const diskPct = pct(l?.disk_used, info.disk_total);
  const [netValue, netUnit] = splitRate((l?.net_in ?? 0) + (l?.net_out ?? 0));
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
      message: "主机和它的全部历史数据都会被删除，此操作无法撤销。",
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
    <div className="page">
      <Link to="/hosts" className="back-link">
        <ArrowLeft size={13} />
        主机
      </Link>
      <div className="detail-head">
        <div style={{ minWidth: 0 }}>
          <div className="row" style={{ gap: 12 }}>
            <StatusIcon state={state.online ? "up" : "offline"} size={18} />
            <h1 className="page-title ellipsis">{a.name}</h1>
          </div>
          {a.note && <p className="page-sub">{a.note}</p>}
          <div className="detail-meta">
            {a.group && <span className="chip">{a.group}</span>}
            <span className="chip mono">{info.platform || "unknown"}</span>
            <span className="chip mono">{info.arch}</span>
            <span className="chip mono">agent {a.version || "-"}</span>
            {state.online ? (
              <span className="chip mono">上报 {ago(state.last_seen)}</span>
            ) : (
              <span className="chip mono" style={{ color: "var(--red)" }}>
                离线 · {ago(state.last_seen || a.last_seen_at)}
              </span>
            )}
            {state.rtt_ms > 0 && <span className="chip mono">rtt {state.rtt_ms} ms</span>}
            {a.public && <span className="chip">公开</span>}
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
          visual={<Sparkline values={live.history[a.id] ?? []} max={100} height={22} fluid />}
          foot={`${info.cpu_cores} 核 · load ${l ? `${l.load1.toFixed(2)} ${l.load5.toFixed(2)} ${l.load15.toFixed(2)}` : "-"}`}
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
          value={netValue}
          unit={netUnit}
          visual={
            <div className="split-bar">
              <span style={{ width: `${inShare}%` }} />
              <span style={{ width: `${100 - inShare}%` }} />
            </div>
          }
          foot={`累计 ↓ ${bytes(l?.net_in_total)} · ↑ ${bytes(l?.net_out_total)}`}
        />
      </div>

      <div className="section-head">
        <div className="section-title">
          历史指标
          <span className="muted">{points.length} points</span>
        </div>
        <Segmented options={ranges} value={range} onChange={setRange} />
      </div>
      <div className="chart-grid">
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
        <Card title="系统信息">
          <dl className="kv">
            <dt>主机名</dt>
            <dd>{info.hostname || "-"}</dd>
            <dt>CPU</dt>
            <dd>{info.cpu_model || "-"}</dd>
            <dt>内核</dt>
            <dd className="mono">{info.kernel || "-"}</dd>
            <dt>虚拟化</dt>
            <dd>{info.virtualization || "-"}</dd>
            <dt>启动时间</dt>
            <dd>{dateTime(info.boot_time * 1000)}</dd>
            <dt>运行时长</dt>
            <dd>{duration(l?.uptime)}</dd>
            <dt>进程 / 连接</dt>
            <dd>
              {l?.procs ?? "-"} · TCP {l?.tcp ?? "-"} · UDP {l?.udp ?? "-"}
            </dd>
            <dt>接入入口</dt>
            <dd className="mono">{state.endpoint || a.endpoint || "-"}</dd>
            <dt>来源 IP</dt>
            <dd className="mono">{a.remote_ip || "-"}</dd>
          </dl>
        </Card>
      </div>

      {l && l.disks.length > 0 && (
        <>
          <div className="section-head">
            <div className="section-title">
              分区
              <span className="muted">{l.disks.length}</span>
            </div>
          </div>
          <div className="card card-body">
            <div className="disk-grid">
              {l.disks.map((d) => (
                <Progress
                  key={d.mountpoint}
                  label={d.mountpoint}
                  value={pct(d.used, d.total)}
                  detail={`${bytes(d.used)} / ${bytes(d.total)}`}
                />
              ))}
            </div>
          </div>
        </>
      )}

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

  return (
    <>
      <div className="section-head">
        <div className="section-title">深入监控</div>
        <span className="muted small">在主机的 Agent 配置中逐项开启，面板无法替主机开启</span>
      </div>
      <div className="chart-grid">
        <Card
          title={
            <span className="row" style={{ gap: 8 }}>
              <FolderSearch size={14} />
              文件统计
              <Badge tone={features?.files ? "green" : "gray"}>{features?.files ? "已开启" : "未开启"}</Badge>
            </span>
          }
          actions={
            <Link to={`/files?agent=${agent.id}`} className="btn btn-ghost btn-sm">
              查看
            </Link>
          }
        >
          {!features?.files ? (
            <div className="muted small mono">deep.files.enabled: true</div>
          ) : (
            <>
              <div className="detail-meta" style={{ marginTop: 0, marginBottom: 12 }}>
                {(features.file_roots ?? []).map((r) => (
                  <span key={r} className="chip mono">
                    {r}
                  </span>
                ))}
              </div>
              {files.length === 0 ? (
                <div className="muted small">没有作用于该主机的文件监控规则</div>
              ) : (
                <div className="deep-list">
                  {files.slice(0, 6).map(({ watch, target }) => (
                    <div key={watch.id} className="deep-item">
                      <StatusIcon state={fileStateKind[target.state]} />
                      <span className="ellipsis">{watch.name}</span>
                      <span className="mono muted ellipsis">{watch.path}</span>
                      <span className="mono">{target.last?.ok ? bytes(target.last.total_bytes) : "—"}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </Card>
        <Card
          title={
            <span className="row" style={{ gap: 8 }}>
              <ScanEye size={14} />
              进程监控
              <Badge tone={features?.processes ? "green" : "gray"}>{features?.processes ? "已开启" : "未开启"}</Badge>
            </span>
          }
          actions={
            <Link to={`/processes?agent=${agent.id}`} className="btn btn-ghost btn-sm">
              查看
            </Link>
          }
        >
          {!features?.processes ? (
            <div className="muted small mono">deep.processes.enabled: true</div>
          ) : (
            <dl className="kv">
              <dt>上次上报</dt>
              <dd>{proc?.last_report ? `${ago(proc.last_report)} · ${proc.total} 个进程` : "等待上报"}</dd>
              <dt>白名单</dt>
              <dd>
                {proc?.rules ?? 0} 条{proc?.baseline_at ? ` · 快照于 ${dateTime(proc.baseline_at)}` : ""}
              </dd>
              <dt>待处理</dt>
              <dd style={{ color: proc?.suspicious ? "var(--red)" : undefined }}>{proc?.suspicious ?? 0} 个可疑进程</dd>
              <dt>高占用</dt>
              <dd>{proc?.high_usage ?? 0} 个进程</dd>
              <dt>命令行</dt>
              <dd>{features.process_cmdline ? "上报（已脱敏）" : "不上报"}</dd>
            </dl>
          )}
        </Card>
      </div>
    </>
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
