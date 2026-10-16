import { BellRing, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { api } from "../api/client";
import type { Agent, AlertEvent, AlertKind, AlertRule, Channel, Monitor } from "../api/types";
import { Badge } from "../components/ui/Badge";
import { Card } from "../components/ui/Card";
import { Empty } from "../components/ui/Empty";
import { Field, Segmented } from "../components/ui/Field";
import { Modal } from "../components/ui/Modal";
import { useApi } from "../hooks/useApi";
import { useLive } from "../hooks/useLive";
import { dateTime } from "../lib/format";

const kinds: Record<AlertKind, { label: string; unit?: string; monitor?: boolean }> = {
  offline: { label: "主机离线" },
  cpu: { label: "CPU 使用率", unit: "%" },
  mem: { label: "内存使用率", unit: "%" },
  disk: { label: "磁盘使用率", unit: "%" },
  load: { label: "Load1" },
  monitor_down: { label: "监控故障", monitor: true },
  cert_expiry: { label: "证书剩余天数", unit: "天", monitor: true },
};

export function AlertsPage() {
  const live = useLive();
  const [tab, setTab] = useState<"events" | "rules">("events");
  const events = useApi<AlertEvent[]>(`/api/alerts?t=${live.alertTick}`, 30000);
  const rules = useApi<AlertRule[]>("/api/alert-rules");
  const agents = useApi<Agent[]>("/api/agents");
  const monitors = useApi<Monitor[]>("/api/monitors");
  const channels = useApi<Channel[]>("/api/channels");
  const [editing, setEditing] = useState<Partial<AlertRule> | null>(null);

  const targetName = (r: AlertRule) => {
    if (!r.target) {
      return kinds[r.kind].monitor ? "全部监控" : "全部主机";
    }
    const list = kinds[r.kind].monitor ? monitors.data?.map((m) => ({ id: String(m.id), name: m.name })) : agents.data;
    return list?.find((x) => x.id === r.target)?.name ?? r.target;
  };

  const remove = async (r: AlertRule) => {
    if (window.confirm(`删除规则 ${r.name}？`)) {
      await api.del(`/api/alert-rules/${r.id}`);
      void rules.reload();
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">(04) — Alerts</div>
          <h1 className="page-title">告警中心</h1>
          <p className="page-sub">规则持续触发达到时长后告警，恢复时自动通知</p>
        </div>
        <div className="row">
          <Segmented
            options={[
              { value: "events", label: "事件" },
              { value: "rules", label: "规则" },
            ]}
            value={tab}
            onChange={setTab}
          />
          <button
            className="btn btn-primary"
            onClick={() =>
              setEditing({
                kind: "offline",
                threshold: 0,
                duration_s: 60,
                enabled: true,
                target: "",
                channel_ids: [],
              })
            }
          >
            <Plus size={16} /> 新建规则
          </button>
        </div>
      </div>

      {tab === "events" ? (
        <Card title="告警事件" icon={<BellRing size={16} className="muted" />}>
          {(events.data ?? []).length === 0 ? (
            <Empty icon={<BellRing size={18} />} title="没有告警事件" />
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>状态</th>
                  <th>内容</th>
                  <th>规则</th>
                  <th>开始</th>
                  <th>恢复</th>
                </tr>
              </thead>
              <tbody>
                {events.data?.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <Badge tone={e.state === "firing" ? "red" : "green"} dot>
                        {e.state === "firing" ? "告警中" : "已恢复"}
                      </Badge>
                    </td>
                    <td>{e.message}</td>
                    <td className="text-2">{e.rule_name}</td>
                    <td className="text-2">{dateTime(e.started_at)}</td>
                    <td className="text-2">{dateTime(e.resolved_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      ) : (
        <div className="grid grid-3">
          {(rules.data ?? []).length === 0 && (
            <div className="card" style={{ gridColumn: "1 / -1" }}>
              <Empty
                icon={<BellRing size={18} />}
                title="还没有告警规则"
                hint="例如：主机离线 60 秒、CPU 持续 5 分钟高于 90%"
              />
            </div>
          )}
          {rules.data?.map((r) => (
            <div className="card card-body" key={r.id}>
              <div className="row between">
                <strong>{r.name}</strong>
                <Badge tone={r.enabled ? "green" : "gray"}>{r.enabled ? "启用" : "停用"}</Badge>
              </div>
              <div className="text-2 small" style={{ marginTop: 8 }}>
                {kinds[r.kind].label}
                {kinds[r.kind].unit !== undefined || r.kind === "load"
                  ? ` ${r.kind === "cert_expiry" ? "<" : ">"} ${r.threshold}${kinds[r.kind].unit ?? ""}`
                  : ""}{" "}
                · 持续 {r.duration_s}s
              </div>
              <div className="row between" style={{ marginTop: 14 }}>
                <span className="chip">{targetName(r)}</span>
                <div className="row">
                  <button className="btn btn-ghost btn-icon" onClick={() => setEditing(r)}>
                    <Pencil size={15} />
                  </button>
                  <button className="btn btn-ghost btn-icon" onClick={() => remove(r)}>
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <RuleModal
          rule={editing}
          agents={agents.data ?? []}
          monitors={monitors.data ?? []}
          channels={channels.data ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => {
            void rules.reload();
            setTab("rules");
          }}
        />
      )}
    </div>
  );
}

interface RuleModalProps {
  rule: Partial<AlertRule>;
  agents: Agent[];
  monitors: Monitor[];
  channels: Channel[];
  onClose: () => void;
  onSaved: () => void;
}

function RuleModal({ rule, agents, monitors, channels, onClose, onSaved }: RuleModalProps) {
  const [r, setR] = useState<Partial<AlertRule>>(rule);
  const [error, setError] = useState("");
  const kind = kinds[r.kind ?? "offline"];
  const targets = kind.monitor
    ? monitors.map((m) => ({ id: String(m.id), name: m.name }))
    : agents.map((a) => ({ id: a.id, name: a.name }));

  const toggleChannel = (id: number) => {
    const ids = r.channel_ids ?? [];
    setR({
      ...r,
      channel_ids: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id],
    });
  };

  const save = async () => {
    try {
      const body = {
        ...r,
        threshold: Number(r.threshold),
        duration_s: Number(r.duration_s),
      };
      if (r.id) {
        await api.put(`/api/alert-rules/${r.id}`, body);
      } else {
        await api.post("/api/alert-rules", body);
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
      title={r.id ? "编辑规则" : "新建规则"}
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
        <Field label="名称" full>
          <input
            className="input"
            value={r.name ?? ""}
            onChange={(e) => setR({ ...r, name: e.target.value })}
            autoFocus
          />
        </Field>
        <Field label="类型">
          <select
            className="select"
            value={r.kind}
            onChange={(e) => setR({ ...r, kind: e.target.value as AlertKind, target: "" })}
          >
            {Object.entries(kinds).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="对象">
          <select className="select" value={r.target} onChange={(e) => setR({ ...r, target: e.target.value })}>
            <option value="">{kind.monitor ? "全部监控" : "全部主机"}</option>
            {targets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Field>
        {(kind.unit !== undefined || r.kind === "load") && (
          <Field
            label={`阈值${kind.unit ? `（${kind.unit}）` : ""}`}
            hint={r.kind === "cert_expiry" ? "剩余天数低于该值时告警" : "高于该值时告警"}
          >
            <input
              className="input"
              type="number"
              value={r.threshold}
              onChange={(e) => setR({ ...r, threshold: Number(e.target.value) })}
            />
          </Field>
        )}
        <Field label="持续时长（秒）">
          <input
            className="input"
            type="number"
            value={r.duration_s}
            onChange={(e) => setR({ ...r, duration_s: Number(e.target.value) })}
          />
        </Field>
        <div className="field full">
          <span className="field-label">通知渠道（不选则发送到全部启用的渠道）</span>
          <div className="row wrap">
            {channels.length === 0 && <span className="small muted">还没有配置通知渠道</span>}
            {channels.map((c) => (
              <label className="check chip" key={c.id}>
                <input
                  type="checkbox"
                  checked={(r.channel_ids ?? []).includes(c.id)}
                  onChange={() => toggleChannel(c.id)}
                />
                {c.name}
              </label>
            ))}
          </div>
        </div>
        <label className="check">
          <input type="checkbox" checked={!!r.enabled} onChange={(e) => setR({ ...r, enabled: e.target.checked })} />
          启用
        </label>
        {error && <div className="error-text full">{error}</div>}
      </div>
    </Modal>
  );
}
