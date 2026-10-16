import { Activity, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { api } from "../api/client";
import type { Agent, Monitor, MonitorSpec, MonitorType } from "../api/types";
import { MonitorBadge } from "../components/ui/Badge";
import { Beats } from "../components/ui/Beats";
import { CopyBox } from "../components/ui/CopyBox";
import { Empty } from "../components/ui/Empty";
import { Field } from "../components/ui/Field";
import { Modal } from "../components/ui/Modal";
import { useApi } from "../hooks/useApi";
import { useLive } from "../hooks/useLive";
import { ago, uptimePct } from "../lib/format";

const typeLabels: Record<MonitorType, string> = {
  http: "HTTP(S)",
  tcp: "TCP 端口",
  icmp: "Ping",
  dns: "DNS",
  tls: "TLS 证书",
  push: "Push 心跳",
};

function target(m: Monitor): string {
  const s = m.spec;
  switch (m.type) {
    case "http":
      return s.url ?? "";
    case "tcp":
    case "tls":
      return `${s.host}:${s.port ?? 443}`;
    case "icmp":
      return s.host ?? "";
    case "dns":
      return `${s.record_type} ${s.name}`;
    default:
      return "被动接收心跳";
  }
}

export function MonitorsPage() {
  const live = useLive();
  const monitors = useApi<Monitor[]>("/api/monitors", 15000);
  const agents = useApi<Agent[]>("/api/agents");
  const [editing, setEditing] = useState<Partial<Monitor> | null>(null);
  const list = monitors.data ?? [];
  const agentName = (id: string) =>
    id === "server" ? "面板服务器" : (agents.data?.find((a) => a.id === id)?.name ?? id);

  const remove = async (m: Monitor) => {
    if (window.confirm(`删除监控 ${m.name}？`)) {
      await api.del(`/api/monitors/${m.id}`);
      void monitors.reload();
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">(03) — Monitors</div>
          <h1 className="page-title">可用性监控</h1>
          <p className="page-sub">由面板服务器或指定主机执行，固定类型探测，不支持脚本</p>
        </div>
        <button
          className="btn btn-primary"
          onClick={() =>
            setEditing({
              type: "http",
              interval_s: 60,
              timeout_s: 10,
              retries: 1,
              enabled: true,
              executor: "server",
              spec: {},
            })
          }
        >
          <Plus size={16} /> 新建监控
        </button>
      </div>

      <div className="card">
        {list.length === 0 ? (
          <Empty
            icon={<Activity size={18} />}
            title="暂无监控项"
            hint="支持 HTTP / TCP / Ping / DNS / TLS 证书 / Push 心跳"
          />
        ) : (
          <div className="card-body" style={{ overflowX: "auto" }}>
            <table className="table">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>状态</th>
                  <th style={{ width: "26%" }}>最近检查</th>
                  <th>24h / 7d</th>
                  <th>延迟</th>
                  <th>执行节点</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((m) => {
                  const status = live.monitors[m.id] ?? m.status;
                  return (
                    <tr key={m.id}>
                      <td>
                        <div>{m.name}</div>
                        <div className="small muted ellipsis" style={{ maxWidth: 280 }}>
                          {typeLabels[m.type]} · {target(m)}
                        </div>
                      </td>
                      <td>
                        <MonitorBadge state={status.state} enabled={m.enabled} />
                        {status.last?.error && (
                          <div
                            className="small muted ellipsis"
                            style={{ maxWidth: 180, marginTop: 4 }}
                            title={status.last.error}
                          >
                            {status.last.error}
                          </div>
                        )}
                      </td>
                      <td>
                        <Beats results={m.recent.map((r) => r.ok)} size={30} />
                        <div className="small muted" style={{ marginTop: 4 }}>
                          {ago(status.last?.ts)}
                        </div>
                      </td>
                      <td>
                        {uptimePct(m.uptime_24h)} <span className="muted">/ {uptimePct(m.uptime_7d)}</span>
                      </td>
                      <td>{status.last ? `${status.last.latency_ms} ms` : "-"}</td>
                      <td className="text-2">{agentName(m.executor)}</td>
                      <td>
                        <div className="row" style={{ justifyContent: "flex-end" }}>
                          <button className="btn btn-ghost btn-icon" onClick={() => setEditing(m)} title="编辑">
                            <Pencil size={15} />
                          </button>
                          <button className="btn btn-ghost btn-icon" onClick={() => remove(m)} title="删除">
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editing && (
        <MonitorModal
          monitor={editing}
          agents={agents.data ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => void monitors.reload()}
        />
      )}
    </div>
  );
}

interface MonitorModalProps {
  monitor: Partial<Monitor>;
  agents: Agent[];
  onClose: () => void;
  onSaved: () => void;
}

function MonitorModal({ monitor, agents, onClose, onSaved }: MonitorModalProps) {
  const [m, setM] = useState<Partial<Monitor>>(monitor);
  const [error, setError] = useState("");
  const spec = m.spec ?? {};
  const setSpec = (patch: MonitorSpec) => setM({ ...m, spec: { ...spec, ...patch } });
  const num = (v: string) => (v === "" ? undefined : Number(v));

  const save = async () => {
    try {
      const body = {
        ...m,
        interval_s: Number(m.interval_s),
        timeout_s: Number(m.timeout_s),
        retries: Number(m.retries),
      };
      if (m.id) {
        await api.put(`/api/monitors/${m.id}`, body);
      } else {
        await api.post("/api/monitors", body);
      }
      onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Modal
      open
      title={m.id ? "编辑监控" : "新建监控"}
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
          <input
            className="input"
            value={m.name ?? ""}
            onChange={(e) => setM({ ...m, name: e.target.value })}
            autoFocus
          />
        </Field>
        <Field label="类型">
          <select
            className="select"
            value={m.type}
            onChange={(e) => setM({ ...m, type: e.target.value as MonitorType, spec: {} })}
            disabled={!!m.id}
          >
            {Object.entries(typeLabels).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>

        {m.type === "http" && (
          <>
            <Field label="URL" full>
              <input
                className="input"
                value={spec.url ?? ""}
                onChange={(e) => setSpec({ url: e.target.value })}
                placeholder="https://example.com/health"
              />
            </Field>
            <Field label="方法">
              <select
                className="select"
                value={spec.method ?? "GET"}
                onChange={(e) => setSpec({ method: e.target.value })}
              >
                <option>GET</option>
                <option>HEAD</option>
                <option>POST</option>
              </select>
            </Field>
            <Field label="关键字" hint="响应中需包含的文本，可留空">
              <input
                className="input"
                value={spec.keyword ?? ""}
                onChange={(e) => setSpec({ keyword: e.target.value })}
              />
            </Field>
            <label className="check">
              <input
                type="checkbox"
                checked={!!spec.follow_redirects}
                onChange={(e) => setSpec({ follow_redirects: e.target.checked })}
              />
              跟随重定向
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={!!spec.ignore_tls_error}
                onChange={(e) => setSpec({ ignore_tls_error: e.target.checked })}
              />
              忽略证书错误
            </label>
          </>
        )}
        {(m.type === "tcp" || m.type === "tls" || m.type === "icmp") && (
          <>
            <Field label="主机">
              <input
                className="input"
                value={spec.host ?? ""}
                onChange={(e) => setSpec({ host: e.target.value })}
                placeholder="example.com"
              />
            </Field>
            {m.type !== "icmp" ? (
              <Field label="端口">
                <input
                  className="input"
                  type="number"
                  value={spec.port ?? (m.type === "tls" ? 443 : "")}
                  onChange={(e) => setSpec({ port: num(e.target.value) })}
                />
              </Field>
            ) : (
              <Field label="包数">
                <input
                  className="input"
                  type="number"
                  value={spec.count ?? 3}
                  onChange={(e) => setSpec({ count: num(e.target.value) })}
                />
              </Field>
            )}
            {m.type === "tls" && (
              <Field label="提前告警天数">
                <input
                  className="input"
                  type="number"
                  value={spec.warn_days ?? 14}
                  onChange={(e) => setSpec({ warn_days: num(e.target.value) })}
                />
              </Field>
            )}
          </>
        )}
        {m.type === "dns" && (
          <>
            <Field label="域名">
              <input className="input" value={spec.name ?? ""} onChange={(e) => setSpec({ name: e.target.value })} />
            </Field>
            <Field label="记录类型">
              <select
                className="select"
                value={spec.record_type ?? "A"}
                onChange={(e) => setSpec({ record_type: e.target.value })}
              >
                {["A", "AAAA", "CNAME", "MX", "TXT", "NS"].map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </Field>
            <Field label="解析服务器" hint="留空使用系统默认">
              <input
                className="input"
                value={spec.resolver ?? ""}
                onChange={(e) => setSpec({ resolver: e.target.value })}
                placeholder="1.1.1.1"
              />
            </Field>
            <Field label="期望结果" hint="可留空">
              <input
                className="input"
                value={spec.expect ?? ""}
                onChange={(e) => setSpec({ expect: e.target.value })}
              />
            </Field>
          </>
        )}
        {m.type === "push" && m.push_token && (
          <div className="full stack">
            <span className="field-label">在任务中定时请求此地址（可加 ?status=down&amp;msg=xxx）</span>
            <CopyBox text={`${window.location.origin}/api/push/${m.push_token}`} />
          </div>
        )}

        {m.type !== "push" && (
          <Field label="执行节点" hint="选择主机后由该主机上的 Agent 发起探测">
            <select className="select" value={m.executor} onChange={(e) => setM({ ...m, executor: e.target.value })}>
              <option value="server">面板服务器</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="间隔（秒）" hint="最小 20 秒">
          <input
            className="input"
            type="number"
            value={m.interval_s}
            onChange={(e) => setM({ ...m, interval_s: Number(e.target.value) })}
          />
        </Field>
        <Field label="超时（秒）">
          <input
            className="input"
            type="number"
            value={m.timeout_s}
            onChange={(e) => setM({ ...m, timeout_s: Number(e.target.value) })}
          />
        </Field>
        <Field label="重试次数" hint="连续失败超过该次数才判定故障">
          <input
            className="input"
            type="number"
            value={m.retries}
            onChange={(e) => setM({ ...m, retries: Number(e.target.value) })}
          />
        </Field>
        <label className="check">
          <input type="checkbox" checked={!!m.enabled} onChange={(e) => setM({ ...m, enabled: e.target.checked })} />
          启用
        </label>
        <label className="check">
          <input type="checkbox" checked={!!m.public} onChange={(e) => setM({ ...m, public: e.target.checked })} />
          在公开状态页展示
        </label>
        {error && <div className="error-text full">{error}</div>}
      </div>
    </Modal>
  );
}
