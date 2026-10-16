import { ArrowLeft, KeyRound, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import type { Agent, AgentCredentials, MetricPoint } from "../api/types";
import { MetricChart } from "../components/charts/MetricChart";
import { OnlineBadge } from "../components/ui/Badge";
import { Card } from "../components/ui/Card";
import { Field, Segmented } from "../components/ui/Field";
import { Modal } from "../components/ui/Modal";
import { Progress } from "../components/ui/Progress";
import { StatCard } from "../components/ui/StatCard";
import { useApi } from "../hooks/useApi";
import { useLive } from "../hooks/useLive";
import { ago, bytes, dateTime, duration, pct, rate } from "../lib/format";
import { Credentials } from "./Hosts";

type Range = "15m" | "1h" | "6h" | "24h" | "7d";

const ranges: { value: Range; label: string }[] = [
  { value: "15m", label: "15 分钟" },
  { value: "1h", label: "1 小时" },
  { value: "6h", label: "6 小时" },
  { value: "24h", label: "24 小时" },
  { value: "7d", label: "7 天" },
];

export function HostDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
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

  const points = metrics.data ?? [];
  const times = useMemo(() => points.map((p) => p.ts), [points]);
  const a = agent.data;
  if (!a) {
    return <div className="page muted">{agent.error ?? "加载中…"}</div>;
  }
  const state = live.agents[a.id] ?? a.state;
  const l = state.latest;
  const info = a.host_info;

  const rotate = async () => {
    if (window.confirm("重置 Token 后旧 Token 立即失效，需要在服务器上更新配置。继续？")) {
      setCreds(await api.post<AgentCredentials>(`/api/agents/${id}/token`));
    }
  };
  const remove = async () => {
    if (window.confirm(`删除主机 ${a.name} 及其全部历史数据？`)) {
      await api.del(`/api/agents/${id}`);
      navigate("/hosts");
    }
  };

  return (
    <div className="page">
      <Link to="/hosts" className="row muted small" style={{ marginBottom: 14 }}>
        <ArrowLeft size={14} /> 返回主机列表
      </Link>
      <div className="page-head">
        <div>
          <div className="eyebrow">(02) — Host detail</div>
          <div className="row">
            <h1 className="page-title">{a.name}</h1>
            <OnlineBadge online={state.online} />
          </div>
          <div className="row wrap" style={{ marginTop: 10 }}>
            {a.group && <span className="chip">{a.group}</span>}
            <span className="chip">{info.platform || "未知系统"}</span>
            <span className="chip">{info.arch}</span>
            <span className="chip">Agent {a.version || "-"}</span>
            <span className="chip">最后上报 {ago(state.last_seen || a.last_seen_at)}</span>
          </div>
        </div>
        <div className="row">
          <button className="btn" onClick={() => setEditing(true)}>
            编辑
          </button>
          <button className="btn" onClick={rotate}>
            <KeyRound size={15} /> 重置 Token
          </button>
          <button className="btn btn-danger" onClick={remove}>
            <Trash2 size={15} />
          </button>
        </div>
      </div>

      <div className="stat-grid">
        <StatCard
          inverse
          label="CPU"
          value={`${(l?.cpu ?? 0).toFixed(1)}%`}
          hint={`${info.cpu_cores} 核 · load ${l ? `${l.load1.toFixed(2)} / ${l.load5.toFixed(2)} / ${l.load15.toFixed(2)}` : "-"}`}
        />
        <StatCard
          label="内存"
          value={`${pct(l?.mem_used, info.mem_total).toFixed(1)}%`}
          hint={`${bytes(l?.mem_used)} / ${bytes(info.mem_total)}`}
        />
        <StatCard
          label="磁盘"
          value={`${pct(l?.disk_used, info.disk_total).toFixed(1)}%`}
          hint={`${bytes(l?.disk_used)} / ${bytes(info.disk_total)}`}
        />
        <StatCard
          label="网络"
          value={rate((l?.net_in ?? 0) + (l?.net_out ?? 0))}
          hint={`累计 ↓ ${bytes(l?.net_in_total)} · ↑ ${bytes(l?.net_out_total)}`}
        />
      </div>

      <div className="row between mt" style={{ marginTop: 24, marginBottom: 12 }}>
        <h3 className="card-title">历史指标</h3>
        <Segmented options={ranges} value={range} onChange={setRange} />
      </div>
      <div className="grid grid-2">
        <Card title="CPU 使用率">
          <MetricChart
            times={times}
            max={100}
            format={(v) => `${v.toFixed(0)}%`}
            series={[
              {
                label: "CPU",
                color: "#4c8dff",
                values: points.map((p) => p.cpu),
              },
            ]}
          />
        </Card>
        <Card title="内存">
          <MetricChart
            times={times}
            format={(v) => bytes(v, 0)}
            series={[
              {
                label: "已用",
                color: "#9b7bff",
                values: points.map((p) => p.mem_used),
              },
              {
                label: "Swap",
                color: "#f0a33a",
                values: points.map((p) => p.swap_used),
              },
            ]}
          />
        </Card>
        <Card title="网络">
          <MetricChart
            times={times}
            format={(v) => rate(v)}
            series={[
              {
                label: "下行",
                color: "#2fbf71",
                values: points.map((p) => p.net_in),
              },
              {
                label: "上行",
                color: "#4c8dff",
                values: points.map((p) => p.net_out),
              },
            ]}
          />
        </Card>
        <Card title="磁盘 IO">
          <MetricChart
            times={times}
            format={(v) => rate(v)}
            series={[
              {
                label: "读",
                color: "#f0a33a",
                values: points.map((p) => p.disk_read),
              },
              {
                label: "写",
                color: "#f05252",
                values: points.map((p) => p.disk_write),
              },
            ]}
          />
        </Card>
        <Card title="连接数">
          <MetricChart
            times={times}
            format={(v) => v.toFixed(0)}
            series={[
              {
                label: "TCP",
                color: "#4c8dff",
                values: points.map((p) => p.tcp),
              },
              {
                label: "UDP",
                color: "#2fbf71",
                values: points.map((p) => p.udp),
              },
            ]}
          />
        </Card>
        <Card title="系统信息">
          <dl className="kv">
            <dt>主机名</dt>
            <dd>{info.hostname || "-"}</dd>
            <dt>CPU</dt>
            <dd>{info.cpu_model || "-"}</dd>
            <dt>内核</dt>
            <dd>{info.kernel || "-"}</dd>
            <dt>虚拟化</dt>
            <dd>{info.virtualization || "-"}</dd>
            <dt>启动时间</dt>
            <dd>{dateTime(info.boot_time * 1000)}</dd>
            <dt>在线时长</dt>
            <dd>{duration(l?.uptime)}</dd>
            <dt>进程 / 连接</dt>
            <dd>
              {l?.procs ?? "-"} / TCP {l?.tcp ?? "-"} · UDP {l?.udp ?? "-"}
            </dd>
            <dt>接入入口</dt>
            <dd className="mono small">{state.endpoint || a.endpoint || "-"}</dd>
            <dt>来源 IP</dt>
            <dd className="mono small">{a.remote_ip || "-"}</dd>
          </dl>
        </Card>
      </div>

      {l && l.disks.length > 0 && (
        <Card title="分区" className="mt">
          <div className="grid grid-3">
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

      <EditHostModal open={editing} agent={a} onClose={() => setEditing(false)} onSaved={() => void agent.reload()} />
      <Modal open={creds !== null} title="新的安装凭据" onClose={() => setCreds(null)}>
        {creds && <Credentials creds={creds} />}
      </Modal>
    </div>
  );
}

function EditHostModal({
  open,
  agent,
  onClose,
  onSaved,
}: {
  open: boolean;
  agent: Agent;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    name: agent.name,
    group: agent.group,
    note: agent.note,
    public: agent.public,
  });
  const save = async () => {
    await api.patch(`/api/agents/${agent.id}`, form);
    onSaved();
    onClose();
  };
  return (
    <Modal
      open={open}
      title="编辑主机"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn btn-primary" onClick={save}>
            保存
          </button>
        </>
      }
    >
      <div className="form">
        <Field label="名称">
          <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="分组">
          <input className="input" value={form.group} onChange={(e) => setForm({ ...form, group: e.target.value })} />
        </Field>
        <Field label="备注" full>
          <input className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        </Field>
        <label className="check full">
          <input
            type="checkbox"
            checked={form.public}
            onChange={(e) => setForm({ ...form, public: e.target.checked })}
          />
          在公开状态页展示（只展示名称和资源占用，不展示 IP）
        </label>
      </div>
    </Modal>
  );
}
