import { NumberInput } from "../components/ui/NumberInput";
import {
  Activity,
  BellRing,
  Cpu,
  FolderSearch,
  Gauge,
  HardDrive,
  MemoryStick,
  Pencil,
  Plus,
  ScanEye,
  ShieldAlert,
  Trash2,
  TrendingUp,
  WifiOff,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import type { Agent, AlertEvent, AlertKind, AlertRule, Channel, FileWatch, Monitor } from "../api/types";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { Empty } from "../components/ui/Empty";
import { Field, Segmented } from "../components/ui/Field";
import { ListGroup } from "../components/ui/ListGroup";
import { Modal } from "../components/ui/Modal";
import { StatusIcon } from "../components/ui/StatusIcon";
import { Switch } from "../components/ui/Switch";
import { useApi } from "../hooks/useApi";
import { useLive } from "../hooks/useLive";
import { dateTime, duration } from "../lib/format";
import { t, tServer } from "../i18n";
import { tx } from "../i18n/tx";

type TargetType = "agent" | "monitor" | "file";

interface KindMeta {
  label: string;
  key: string;
  icon: typeof Cpu;
  unit?: string;
  target: TargetType;
  threshold?: boolean;
  hint?: string;
}

const kinds: Record<AlertKind, KindMeta> = {
  offline: { label: t("主机离线"), key: "offline", icon: WifiOff, target: "agent" },
  cpu: { label: "CPU", key: "cpu", icon: Cpu, unit: "%", target: "agent", threshold: true },
  mem: { label: t("内存"), key: "mem", icon: MemoryStick, unit: "%", target: "agent", threshold: true },
  disk: { label: t("磁盘"), key: "disk", icon: HardDrive, unit: "%", target: "agent", threshold: true },
  load: { label: "Load1", key: "load1", icon: Gauge, target: "agent", threshold: true },
  monitor_down: { label: t("监控故障"), key: "down", icon: Activity, target: "monitor" },
  cert_expiry: {
    label: t("证书到期"),
    key: "cert_days",
    icon: ShieldAlert,
    unit: "d",
    target: "monitor",
    threshold: true,
  },
  file_breach: {
    label: t("文件超限"),
    key: "file_breach",
    icon: FolderSearch,
    target: "file",
    hint: t("文件监控规则超过它设置的条件时告警，条件在文件监控中编辑。"),
  },
  process_suspicious: {
    label: t("可疑进程"),
    key: "suspicious",
    icon: ScanEye,
    target: "agent",
    hint: t(
      "发现新程序、从临时目录运行或可执行文件已删除的进程时告警，每个进程单独通知，标记已处理或加入白名单后恢复。",
    ),
  },
  process_usage: {
    label: t("进程高占用"),
    key: "proc_usage",
    icon: TrendingUp,
    target: "agent",
    hint: t("进程 CPU 或内存持续超过进程监控设置的阈值时告警，占用回落后恢复。"),
  },
};

const allTargets: Record<TargetType, string> = {
  agent: t("全部主机"),
  monitor: t("全部监控"),
  file: t("全部文件监控"),
};

function seconds(s: number): string {
  return s % 60 === 0 ? `${s / 60}m` : `${s}s`;
}

function Condition({ rule }: { rule: AlertRule }) {
  const k = kinds[rule.kind];
  if (!k.threshold) {
    return (
      <span className="cond">
        {k.key} <span className="op">≥</span> {seconds(rule.duration_s)}
      </span>
    );
  }
  return (
    <span className="cond">
      {k.key} <span className="op">{rule.kind === "cert_expiry" ? "<" : ">"}</span> {rule.threshold}
      {k.unit ?? ""}
      <span className="muted">for {seconds(rule.duration_s)}</span>
    </span>
  );
}

type Tab = "events" | "rules";

const blank: Partial<AlertRule> = {
  kind: "offline",
  threshold: 0,
  duration_s: 60,
  enabled: true,
  target: "",
  channel_ids: [],
};

export function AlertsPage() {
  const live = useLive();
  const confirm = useConfirm();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>("events");
  const events = useApi<AlertEvent[]>(`/api/alerts?t=${live.alertTick}`, 30000);
  const rules = useApi<AlertRule[]>("/api/alert-rules");
  const agents = useApi<Agent[]>("/api/agents");
  const monitors = useApi<Monitor[]>("/api/monitors");
  const watches = useApi<FileWatch[]>("/api/files");
  const channels = useApi<Channel[]>("/api/channels");
  const [editing, setEditing] = useState<Partial<AlertRule> | null>(null);
  const eventList = events.data ?? [];
  const ruleList = rules.data ?? [];
  const firing = eventList.filter((e) => e.state === "firing");
  const resolved = eventList.filter((e) => e.state !== "firing");

  useEffect(() => {
    if (params.get("new") === "1") {
      setEditing({ ...blank });
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  const targetLists: Record<TargetType, { id: string; name: string }[]> = {
    agent: (agents.data ?? []).map((a) => ({ id: a.id, name: a.name })),
    monitor: (monitors.data ?? []).map((m) => ({ id: String(m.id), name: m.name })),
    file: (watches.data ?? []).map((w) => ({ id: String(w.id), name: w.name })),
  };

  const targetName = (r: AlertRule) => {
    const type = kinds[r.kind].target;
    if (!r.target) {
      return allTargets[type];
    }
    return targetLists[type].find((x) => x.id === r.target)?.name ?? r.target;
  };

  const toggle = async (r: AlertRule) => {
    await api.put(`/api/alert-rules/${r.id}`, { ...r, enabled: !r.enabled });
    toast(t("{0} 已{1}", r.name, r.enabled ? t("停用") : t("启用")));
    void rules.reload();
  };

  const remove = async (r: AlertRule) => {
    const ok = await confirm({ title: t("删除规则 {0}", r.name), confirm: t("删除"), danger: true });
    if (ok) {
      await api.del(`/api/alert-rules/${r.id}`);
      toast(t("已删除 {0}", r.name));
      void rules.reload();
    }
  };

  return (
    <div className="page">
      <div className="page-head page-head-row">
        <div>
          <h1 className="page-title">{t("告警中心")}</h1>
          <p className="page-sub">
            {tx("{0} 条告警中，共 {1} 条规则", <b>{firing.length}</b>, <b>{ruleList.length}</b>)}
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={() => setEditing({ ...blank })}>
            <Plus size={14} />
            {t("新建规则")}
          </button>
        </div>
      </div>

      <div className="toolbar">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "events", label: t("事件"), count: eventList.length },
            { value: "rules", label: t("规则"), count: ruleList.length },
          ]}
        />
      </div>

      {tab === "events" &&
        (eventList.length === 0 ? (
          <div className="card">
            <Empty icon={<BellRing size={16} />} title={t("没有告警事件")} hint={t("规则触发后，事件会出现在这里")} />
          </div>
        ) : (
          <div className="list-card">
            {[
              { title: t("告警中"), items: firing, icon: <StatusIcon state="down" /> },
              { title: t("已恢复"), items: resolved, icon: <StatusIcon state="up" /> },
            ]
              .filter((g) => g.items.length > 0)
              .map((g) => (
                <ListGroup key={g.title} title={g.title} count={g.items.length} icon={g.icon}>
                  {g.items.map((e) => (
                    <EventRow key={e.id} event={e} />
                  ))}
                </ListGroup>
              ))}
          </div>
        ))}

      {tab === "rules" &&
        (ruleList.length === 0 ? (
          <div className="card">
            <Empty
              icon={<BellRing size={16} />}
              title={t("还没有告警规则")}
              hint={t("例如：主机离线 60 秒、CPU 持续 5 分钟高于 90%、证书剩余不足 14 天")}
              action={
                <button type="button" className="btn btn-primary" onClick={() => setEditing({ ...blank })}>
                  {t("新建规则")}
                </button>
              }
            />
          </div>
        ) : (
          <div className="list-card">
            {ruleList.map((r) => {
              const K = kinds[r.kind];
              return (
                <div key={r.id} className="lrow rule-row clickable" onClick={() => setEditing(r)}>
                  <div style={{ minWidth: 0 }}>
                    <div className="lrow-title">
                      <K.icon size={14} className="muted" />
                      <span className="ellipsis">{r.name}</span>
                    </div>
                    <div className="lrow-sub">{K.label}</div>
                  </div>
                  <div className="hide-sm">
                    <Condition rule={r} />
                  </div>
                  <div className="hide-sm">
                    <span className="chip">{targetName(r)}</span>
                  </div>
                  <div onClick={(e) => e.stopPropagation()}>
                    <Switch checked={r.enabled} onChange={() => void toggle(r)} />
                  </div>
                  <div className="lrow-actions" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon btn-sm"
                      onClick={() => setEditing(r)}
                      title={t("编辑")}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon btn-sm"
                      onClick={() => remove(r)}
                      title={t("删除")}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ))}

      {editing && (
        <RuleModal
          rule={editing}
          targets={targetLists}
          channels={channels.data ?? []}
          onClose={() => setEditing(null)}
          onSaved={(name) => {
            toast(t("已保存 {0}", name));
            void rules.reload();
            setTab("rules");
          }}
        />
      )}
    </div>
  );
}

function EventRow({ event }: { event: AlertEvent }) {
  const end = event.resolved_at || Date.now();
  const lasted = duration(Math.max(60, (end - event.started_at) / 1000));
  return (
    <div className="lrow event-row">
      <div style={{ minWidth: 0 }}>
        <div className="lrow-title">
          <StatusIcon state={event.state === "firing" ? "down" : "up"} />
          <span className="ellipsis">{tServer(event.message)}</span>
        </div>
        <div className="lrow-sub">{event.rule_name}</div>
      </div>
      <div className="hide-sm">
        <span className="chip">{event.target_name || event.target || "-"}</span>
      </div>
      <div className="lrow-meta hide-sm" style={{ textAlign: "left" }}>
        {dateTime(event.started_at)}
      </div>
      <div className="lrow-meta">
        <div>{event.state === "firing" ? t("已持续 {0}", lasted) : t("持续 {0}", lasted)}</div>
      </div>
    </div>
  );
}

interface RuleModalProps {
  rule: Partial<AlertRule>;
  targets: Record<TargetType, { id: string; name: string }[]>;
  channels: Channel[];
  onClose: () => void;
  onSaved: (name: string) => void;
}

function RuleModal({ rule, targets: targetLists, channels, onClose, onSaved }: RuleModalProps) {
  // a new rule starts with every enabled channel selected
  const [r, setR] = useState<Partial<AlertRule>>(() =>
    rule.id ? rule : { ...rule, channel_ids: channels.filter((c) => c.enabled).map((c) => c.id) },
  );
  const [error, setError] = useState("");
  const kind = kinds[r.kind ?? "offline"];
  const targets = targetLists[kind.target];

  const toggleChannel = (id: number) => {
    const ids = r.channel_ids ?? [];
    setR({ ...r, channel_ids: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id] });
  };

  const save = async () => {
    try {
      const body = { ...r, threshold: Number(r.threshold), duration_s: Number(r.duration_s) };
      if (r.id) {
        await api.put(`/api/alert-rules/${r.id}`, body);
      } else {
        await api.post("/api/alert-rules", body);
      }
      onSaved(r.name ?? "");
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  let preview: ReactNode = null;
  if (r.kind) {
    preview = <Condition rule={{ ...(r as AlertRule), threshold: Number(r.threshold ?? 0) }} />;
  }

  return (
    <Modal
      open
      crumb={t("告警规则")}
      title={r.id ? r.name : t("新建规则")}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("取消")}
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            {r.id ? t("保存") : t("创建")}
          </button>
        </>
      }
    >
      <div className="form">
        <div className="form-section">
          <div className="form-section-title">{t("条件")}</div>
          <div className="option-grid compact">
            {(Object.keys(kinds) as AlertKind[]).map((k) => {
              const K = kinds[k];
              return (
                <button
                  key={k}
                  type="button"
                  className={`option-card ${r.kind === k ? "on" : ""}`}
                  onClick={() => setR({ ...r, kind: k, target: "" })}
                >
                  <K.icon size={15} />
                  <div className="t">{K.label}</div>
                </button>
              );
            })}
          </div>
          <Field label={t("名称")} full>
            <input
              className="input"
              value={r.name ?? ""}
              onChange={(e) => setR({ ...r, name: e.target.value })}
              placeholder={t("例如 生产机 CPU 过高")}
              autoFocus
            />
          </Field>
          {kind.hint && (
            <div className="notice full">
              <kind.icon size={14} />
              <span>{kind.hint}</span>
            </div>
          )}
          <Field label={t("对象")}>
            <select className="select" value={r.target} onChange={(e) => setR({ ...r, target: e.target.value })}>
              <option value="">{allTargets[kind.target]}</option>
              {targets.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("持续时长（秒）")}>
            <NumberInput
              min={0}
              max={86400}
              value={r.duration_s}
              onChange={(v) => setR({ ...r, duration_s: v ?? 0 })}
            />
          </Field>
          {kind.threshold && (
            <Field
              label={t("阈值{0}", kind.unit ? t("（{0}）", kind.unit === "d" ? t("天") : kind.unit) : "")}
              hint={r.kind === "cert_expiry" ? t("剩余天数低于该值时告警") : t("高于该值时告警")}
            >
              <NumberInput
                min={0}
                max={kind.unit === "%" ? 100 : undefined}
                decimal={r.kind !== "cert_expiry"}
                value={r.threshold}
                onChange={(v) => setR({ ...r, threshold: v ?? 0 })}
              />
            </Field>
          )}
          <div className="field">
            <span className="field-label">{t("预览")}</span>
            <div className="input row" style={{ background: "var(--surface-2)" }}>
              {preview}
            </div>
          </div>
        </div>

        <div className="form-section">
          <div className="form-section-title">{t("通知")}</div>
          <div className="field full">
            <span className="field-label">{t("通知渠道")}</span>
            <div className="row wrap">
              {channels.length === 0 && <span className="small muted">{t("还没有配置通知渠道")}</span>}
              {channels.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`chip ${(r.channel_ids ?? []).includes(c.id) ? "on" : ""}`}
                  onClick={() => toggleChannel(c.id)}
                >
                  {c.name}
                </button>
              ))}
            </div>
            <span className="field-hint">{t("都不选时只记录告警，不发送通知")}</span>
          </div>
          <Switch checked={!!r.enabled} onChange={(v) => setR({ ...r, enabled: v })} label={t("启用规则")} />
        </div>
        {error && <div className="error-text full">{error}</div>}
      </div>
    </Modal>
  );
}
