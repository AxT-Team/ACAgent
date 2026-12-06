import {
  Activity,
  Globe,
  Pencil,
  Plug,
  Plus,
  Radio,
  Server,
  ShieldCheck,
  Signpost,
  Trash2,
  Webhook,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import type { Agent, Monitor, MonitorSpec, MonitorStatus, MonitorType } from "../api/types";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { Beats } from "../components/ui/Beats";
import { CopyBox } from "../components/ui/CopyBox";
import { Empty } from "../components/ui/Empty";
import { Field, Segmented } from "../components/ui/Field";
import { ListGroup } from "../components/ui/ListGroup";
import { Modal } from "../components/ui/Modal";
import { SearchInput } from "../components/ui/SearchInput";
import { StatusIcon, statusLabels, type StatusKind } from "../components/ui/StatusIcon";
import { Switch } from "../components/ui/Switch";
import { useApi } from "../hooks/useApi";
import { useLive } from "../hooks/useLive";
import { ago, uptimePct } from "../lib/format";
import { beatsOf, monitorKind } from "../lib/status";

const types: Record<MonitorType, { label: string; desc: string; icon: typeof Globe }> = {
  http: { label: "HTTP(S)", desc: "状态码与关键字", icon: Globe },
  tcp: { label: "TCP", desc: "端口连通性", icon: Plug },
  icmp: { label: "Ping", desc: "延迟与丢包", icon: Radio },
  dns: { label: "DNS", desc: "解析结果", icon: Signpost },
  tls: { label: "TLS 证书", desc: "有效期与链路", icon: ShieldCheck },
  push: { label: "Push", desc: "被动接收心跳", icon: Webhook },
};

const groupOrder: StatusKind[] = ["down", "pending", "up", "paused"];

type Filter = "all" | StatusKind;

function target(m: Partial<Monitor>): string {
  const s = m.spec ?? {};
  switch (m.type) {
    case "http":
      return s.url ?? "";
    case "tcp":
    case "tls":
      return `${s.host}:${s.port ?? 443}`;
    case "icmp":
      return s.host ?? "";
    case "dns":
      return `${s.record_type ?? "A"} ${s.name}`;
    default:
      return "等待心跳请求";
  }
}

const blank: Partial<Monitor> = {
  type: "http",
  interval_s: 60,
  timeout_s: 10,
  retries: 1,
  enabled: true,
  executor: "server",
  spec: {},
};

export function MonitorsPage() {
  const live = useLive();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const toast = useToast();
  const monitors = useApi<Monitor[]>("/api/monitors", 15000);
  const agents = useApi<Agent[]>("/api/agents");
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const [filter, setFilter] = useState<Filter>("all");
  const [editing, setEditing] = useState<Partial<Monitor> | null>(null);
  const all = monitors.data ?? [];

  useEffect(() => {
    if (params.get("new") === "1") {
      setEditing({ ...blank });
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  const agentName = useCallback(
    (id: string) => (id === "server" ? "面板服务器" : (agents.data?.find((a) => a.id === id)?.name ?? id)),
    [agents.data],
  );

  const statusOf = (m: Monitor): MonitorStatus => live.monitors[m.id] ?? m.status;
  const kindOf = (m: Monitor) => monitorKind(m, statusOf(m));
  const counts = groupOrder.reduce<Record<string, number>>((acc, k) => {
    acc[k] = all.filter((m) => kindOf(m) === k).length;
    return acc;
  }, {});

  const needle = query.trim().toLowerCase();
  const list = all.filter((m) => {
    if (filter !== "all" && kindOf(m) !== filter) {
      return false;
    }
    if (needle === "") {
      return true;
    }
    return `${m.name} ${target(m)} ${m.type}`.toLowerCase().includes(needle);
  });

  const remove = async (m: Monitor) => {
    const ok = await confirm({
      title: `删除 ${m.name}`,
      message: "监控项和它的全部检查记录都会被删除。",
      confirm: "删除",
      danger: true,
    });
    if (ok) {
      await api.del(`/api/monitors/${m.id}`);
      toast(`已删除 ${m.name}`);
      void monitors.reload();
    }
  };

  return (
    <div className="page">
      <div className="page-head page-head-row">
        <div>
          <h1 className="page-title">可用性监控</h1>
          <p className="page-sub">
            共 <b>{all.length}</b> 项，<b>{counts.up}</b> 项正常
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={() => setEditing({ ...blank })}>
            <Plus size={14} />
            新建监控
          </button>
        </div>
      </div>

      {all.length > 0 && (
        <div className="toolbar toolbar-row">
          <SearchInput value={query} onChange={setQuery} placeholder="搜索名称或目标…" />
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "全部", count: all.length },
              { value: "down", label: "故障", count: counts.down },
              { value: "up", label: "正常", count: counts.up },
              { value: "paused", label: "暂停", count: counts.paused },
            ]}
          />
        </div>
      )}

      {all.length === 0 ? (
        <div className="card">
          <Empty
            icon={<Activity size={16} />}
            title="还没有监控项"
            hint="可以监控网站、端口、Ping、DNS 解析和证书有效期，也可以让定时任务通过 Push 上报心跳。"
            action={
              <button type="button" className="btn btn-primary" onClick={() => setEditing({ ...blank })}>
                新建监控
              </button>
            }
          />
        </div>
      ) : list.length === 0 ? (
        <div className="card">
          <Empty icon={<Activity size={16} />} title="没有匹配的监控项" hint="换个关键字或筛选条件试试" />
        </div>
      ) : (
        <div className="list-card">
          {groupOrder.map((kind) => {
            const items = list.filter((m) => kindOf(m) === kind);
            if (items.length === 0) {
              return null;
            }
            return (
              <ListGroup key={kind} title={statusLabels[kind]} count={items.length} icon={<StatusIcon state={kind} />}>
                {items.map((m) => {
                  const status = statusOf(m);
                  const TypeIcon = types[m.type].icon;
                  return (
                    <div key={m.id} className="lrow mon-row clickable" onClick={() => navigate(`/monitors/${m.id}`)}>
                      <div style={{ minWidth: 0 }}>
                        <div className="lrow-title">
                          <StatusIcon state={kindOf(m)} />
                          <span className="ellipsis">{m.name}</span>
                          <span className="type-tag">{m.type.toUpperCase()}</span>
                        </div>
                        <div className="lrow-sub ellipsis mono">
                          {status.state === "down" && status.last?.error ? (
                            <span style={{ color: "var(--red)" }}>{status.last.error}</span>
                          ) : (
                            target(m)
                          )}
                        </div>
                      </div>
                      <div className="hide-sm">
                        <Beats items={beatsOf(m.recent)} size={30} />
                        <div className="lrow-sub">
                          <TypeIcon size={11} style={{ verticalAlign: -1, marginRight: 4 }} />
                          {ago(status.last?.ts)} · 每 {m.interval_s}s
                        </div>
                      </div>
                      <div className="lrow-meta hide-sm">
                        <div>{uptimePct(m.uptime_24h)}</div>
                        <div className="muted">7d {uptimePct(m.uptime_7d)}</div>
                      </div>
                      <div className="lrow-meta hide-sm">{status.last ? `${status.last.latency_ms} ms` : "-"}</div>
                      <div className="lrow-meta show-sm">
                        <div>{uptimePct(m.uptime_24h)}</div>
                        <div className="muted">{status.last ? `${status.last.latency_ms} ms` : "-"}</div>
                      </div>
                      <div className="hide-sm">
                        <span className="chip">
                          <Server size={11} />
                          <span className="ellipsis" style={{ maxWidth: 80 }}>
                            {agentName(m.executor)}
                          </span>
                        </span>
                      </div>
                      <div className="show-sm mon-beats-sm">
                        <Beats items={beatsOf(m.recent)} size={30} fill />
                      </div>
                      <div className="lrow-actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon btn-sm mon-edit"
                          onClick={() => setEditing(m)}
                          title="编辑"
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon btn-sm"
                          onClick={() => remove(m)}
                          title="删除"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </ListGroup>
            );
          })}
        </div>
      )}

      {editing && (
        <MonitorModal
          monitor={editing}
          agents={agents.data ?? []}
          onClose={() => setEditing(null)}
          onSaved={(name) => {
            toast(`已保存 ${name}`);
            void monitors.reload();
          }}
        />
      )}
    </div>
  );
}

interface MonitorModalProps {
  monitor: Partial<Monitor>;
  agents: Agent[];
  onClose: () => void;
  onSaved: (name: string) => void;
}

export function MonitorModal({ monitor, agents, onClose, onSaved }: MonitorModalProps) {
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
      onSaved(m.name ?? "");
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Modal
      open
      crumb="监控"
      title={m.id ? m.name : "新建监控"}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            {m.id ? "保存" : "创建"}
          </button>
        </>
      }
    >
      <div className="form">
        <div className="form-section">
          <div className="form-section-title">类型</div>
          <div className="option-grid">
            {(Object.keys(types) as MonitorType[]).map((t) => {
              const T = types[t];
              return (
                <button
                  key={t}
                  type="button"
                  className={`option-card ${m.type === t ? "on" : ""}`}
                  disabled={!!m.id && m.type !== t}
                  onClick={() => setM({ ...m, type: t, spec: {} })}
                >
                  <T.icon size={16} />
                  <div>
                    <div className="t">{T.label}</div>
                    <div className="d">{T.desc}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="form-section">
          <div className="form-section-title">目标</div>
          <Field label="名称" full>
            <input
              className="input"
              value={m.name ?? ""}
              onChange={(e) => setM({ ...m, name: e.target.value })}
              placeholder="例如 官网首页"
              autoFocus
            />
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
              <Field label="关键字" hint="响应中需要包含的文本，可留空">
                <input
                  className="input"
                  value={spec.keyword ?? ""}
                  onChange={(e) => setSpec({ keyword: e.target.value })}
                />
              </Field>
              <Switch
                checked={!!spec.follow_redirects}
                onChange={(v) => setSpec({ follow_redirects: v })}
                label="跟随重定向"
              />
              <Switch
                checked={!!spec.ignore_tls_error}
                onChange={(v) => setSpec({ ignore_tls_error: v })}
                label="忽略证书错误"
                hint="自签证书的内网服务可以打开"
              />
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
                <Field label="提前告警天数" hint="剩余天数低于该值时判定为故障">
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
                <input
                  className="input"
                  value={spec.name ?? ""}
                  onChange={(e) => setSpec({ name: e.target.value })}
                  placeholder="example.com"
                />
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

          {m.type === "push" &&
            (m.push_token ? (
              <div className="field full">
                <span className="field-label">在定时任务中请求此地址，可加 ?status=down&amp;msg=xxx 主动上报故障</span>
                <CopyBox text={`${window.location.origin}/api/push/${m.push_token}`} />
              </div>
            ) : (
              <div className="notice full">
                <Webhook size={14} />
                <span>创建后会生成一个专用的上报地址，超过检查间隔没有收到请求即判定为故障。</span>
              </div>
            ))}
        </div>

        <div className="form-section">
          <div className="form-section-title">调度</div>
          {m.type !== "push" && (
            <Field label="执行节点" hint="选择主机后由该主机上的 Agent 发起探测" full>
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
        </div>

        <div className="form-section">
          <div className="form-section-title">可见性</div>
          <Switch checked={!!m.enabled} onChange={(v) => setM({ ...m, enabled: v })} label="启用" />
          <Switch
            checked={!!m.public}
            onChange={(v) => setM({ ...m, public: v })}
            label="在公开状态页展示"
            hint="只展示名称、类型和可用率，不展示目标地址"
          />
        </div>
        {error && <div className="error-text full">{error}</div>}
      </div>
    </Modal>
  );
}
