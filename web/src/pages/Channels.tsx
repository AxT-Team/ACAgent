import { ArrowLeft, BellRing, Bot, Mail, MessageSquare, Pencil, Plus, Send, Trash2, Webhook } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "../api/client";
import type { Channel, ChannelField, ChannelKind } from "../api/types";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { Empty } from "../components/ui/Empty";
import { Field } from "../components/ui/Field";
import { Modal } from "../components/ui/Modal";
import { SearchInput } from "../components/ui/SearchInput";
import { Switch } from "../components/ui/Switch";
import { useApi } from "../hooks/useApi";
import { useAuth } from "../hooks/useAuth";
import { t, tServer } from "../i18n";
import { tx } from "../i18n/tx";

// Icons for the icon names channel types declare; unknown names fall back
// to a bell, so new server-side channel types work without UI changes.
const icons: Record<string, typeof Send> = {
  telegram: Send,
  mail: Mail,
  webhook: Webhook,
  bot: Bot,
  chat: MessageSquare,
};

function KindIcon({ kind, size = 14 }: { kind?: ChannelKind; size?: number }) {
  const Icon = (kind && icons[kind.icon]) || BellRing;
  return <Icon size={size} />;
}

type TestState = { state: "sending" | "ok" | "error"; text: string };

export function ChannelsPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const { isAdmin } = useAuth();
  const channels = useApi<Channel[]>("/api/channels");
  const kinds = useApi<ChannelKind[]>("/api/channel-types");
  const [editing, setEditing] = useState<Partial<Channel> | null>(null);
  const [tests, setTests] = useState<Record<number, TestState>>({});
  const list = channels.data ?? [];
  const kindList = useMemo(() => (kinds.data ?? []).map(translateKind), [kinds.data]);
  const kindOf = (type?: string) => kindList.find((k) => k.type === type);

  const test = async (c: Channel) => {
    setTests((cur) => ({ ...cur, [c.id]: { state: "sending", text: t("发送中…") } }));
    try {
      await api.post(`/api/channels/${c.id}/test`);
      setTests((cur) => ({ ...cur, [c.id]: { state: "ok", text: t("测试消息已发送") } }));
      toast(t("已向 {0} 发送测试消息", c.name));
    } catch (err) {
      const message = (err as Error).message;
      setTests((cur) => ({ ...cur, [c.id]: { state: "error", text: message } }));
      toast(t("{0} 发送失败", c.name), "error");
    }
  };

  const toggle = async (c: Channel) => {
    await api.put(`/api/channels/${c.id}`, { ...c, enabled: !c.enabled });
    void channels.reload();
  };

  const remove = async (c: Channel) => {
    const ok = await confirm({
      title: t("删除 {0}", c.name),
      message: t("使用这个渠道的告警规则将改为发送到其他启用的渠道。"),
      confirm: t("删除"),
      danger: true,
    });
    if (ok) {
      await api.del(`/api/channels/${c.id}`);
      toast(t("已删除 {0}", c.name));
      void channels.reload();
    }
  };

  const addButton = isAdmin && (
    <button type="button" className="btn btn-primary" onClick={() => setEditing({ enabled: true, config: {} })}>
      <Plus size={14} />
      {t("添加渠道")}
    </button>
  );

  return (
    <div className="page">
      <div className="page-head page-head-row">
        <div>
          <h1 className="page-title">{t("通知渠道")}</h1>
          <p className="page-sub">
            {tx("共 {0} 个渠道，{1} 个已启用", <b>{list.length}</b>, <b>{list.filter((c) => c.enabled).length}</b>)}
          </p>
        </div>
        <div className="page-actions">{addButton}</div>
      </div>

      {list.length === 0 ? (
        <div className="card">
          <Empty
            icon={<Send size={16} />}
            title={t("还没有通知渠道")}
            hint={
              kindList.length > 0
                ? t("支持 {0}。添加后，告警和恢复通知会发送到这里。", kindList.map((k) => k.label).join(t("、")))
                : t("添加后，告警和恢复通知会发送到这里。")
            }
            action={addButton || undefined}
          />
        </div>
      ) : (
        <div className="list-card">
          {list.map((c) => {
            const kind = kindOf(c.type);
            const cur = tests[c.id];
            const summary = kind?.summary ? c.config[kind.summary] : "";
            return (
              <div
                key={c.id}
                className={`lrow channel-row ${isAdmin ? "clickable" : ""}`}
                onClick={isAdmin ? () => setEditing(c) : undefined}
              >
                <div className="row" style={{ gap: 12, minWidth: 0 }}>
                  <span className="channel-icon">
                    <KindIcon kind={kind} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="lrow-title">
                      <span className="ellipsis">{c.name}</span>
                    </div>
                    <div className="lrow-sub">{kind?.label ?? c.type}</div>
                  </div>
                </div>
                <div className="mono text-2 ellipsis hide-sm">{summary || "—"}</div>
                <div className="small ellipsis hide-sm">
                  {cur && (
                    <span
                      style={{
                        color: cur.state === "error" ? "var(--red)" : cur.state === "ok" ? "var(--green)" : "var(--muted)",
                      }}
                      title={cur.text}
                    >
                      {cur.text}
                    </span>
                  )}
                </div>
                <div onClick={(e) => e.stopPropagation()}>
                  <Switch checked={c.enabled} onChange={() => void toggle(c)} disabled={!isAdmin} />
                </div>
                <div
                  className="row admin-only"
                  style={{ justifyContent: "flex-end", gap: 2 }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => test(c)}
                    disabled={cur?.state === "sending"}
                  >
                    {t("发送测试")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm channel-edit"
                    onClick={() => setEditing(c)}
                    title={t("编辑")}
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    onClick={() => remove(c)}
                    title={t("删除")}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editing && (
        <ChannelModal
          channel={editing}
          kinds={kindList}
          onClose={() => setEditing(null)}
          onSaved={(name) => {
            toast(t("已保存 {0}", name));
            void channels.reload();
          }}
        />
      )}
    </div>
  );
}

function defaults(kind: ChannelKind): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of kind.fields) {
    if (f.default) {
      out[f.key] = f.default;
    }
  }
  return out;
}

interface ChannelModalProps {
  channel: Partial<Channel>;
  kinds: ChannelKind[];
  onClose: () => void;
  onSaved: (name: string) => void;
}

// ChannelModal adds a channel in two steps (pick a type, then fill in its
// settings) or edits an existing one.
function ChannelModal({ channel, kinds, onClose, onSaved }: ChannelModalProps) {
  const [c, setC] = useState<Partial<Channel>>(channel);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const kind = kinds.find((k) => k.type === c.type);
  const cfg = c.config ?? {};

  const pick = (k: ChannelKind) => {
    setC({ ...c, type: k.type, config: defaults(k), name: c.name || k.label });
    setError("");
  };

  const save = async () => {
    if (!kind) {
      return;
    }
    setSaving(true);
    try {
      if (c.id) {
        await api.put(`/api/channels/${c.id}`, c);
      } else {
        await api.post("/api/channels", c);
      }
      onSaved(c.name ?? "");
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (!kind) {
    const needle = query.trim().toLowerCase();
    const shown = kinds.filter(
      (k) => !needle || `${k.label} ${k.description} ${k.type}`.toLowerCase().includes(needle),
    );
    return (
      <Modal
        open
        crumb={t("通知渠道")}
        title={t("添加渠道")}
        onClose={onClose}
        footer={
          <button type="button" className="btn" onClick={onClose}>
            {t("取消")}
          </button>
        }
      >
        <div className="stack">
          <p className="text-2 small">{t("选择要添加的渠道类型。")}</p>
          {kinds.length > 6 && <SearchInput value={query} onChange={setQuery} placeholder={t("搜索渠道类型…")} />}
          <div className="option-grid channel-kinds">
            {shown.map((k) => (
              <button key={k.type} type="button" className="option-card" onClick={() => pick(k)}>
                <KindIcon kind={k} size={16} />
                <div>
                  <div className="t">{k.label}</div>
                  <div className="d">{k.description}</div>
                </div>
              </button>
            ))}
          </div>
          {shown.length === 0 && <div className="muted small">{t("没有匹配的渠道类型")}</div>}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open
      crumb={c.id ? t("通知渠道") : t("添加渠道")}
      title={c.id ? c.name : kind.label}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("取消")}
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
            {c.id ? t("保存") : t("创建")}
          </button>
        </>
      }
    >
      <div className="form">
        <div className="form-section">
          <div className="form-section-title row" style={{ justifyContent: "space-between" }}>
            <span className="row" style={{ gap: 8 }}>
              <KindIcon kind={kind} />
              {kind.label}
            </span>
            {!c.id && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setC({ ...c, type: undefined, config: {} })}
              >
                <ArrowLeft size={13} />
                {t("更换类型")}
              </button>
            )}
          </div>
          <p className="field-hint full" style={{ marginTop: -4 }}>
            {kind.description}
          </p>
          <Field label={t("名称")} full>
            <input
              className="input"
              value={c.name ?? ""}
              onChange={(e) => setC({ ...c, name: e.target.value })}
              placeholder={t("例如 运维群、值班邮箱")}
              autoFocus
            />
          </Field>
          {kind.fields.map((f) => (
            <Field key={f.key} label={f.required ? `${f.label} *` : f.label} hint={f.hint} full={f.full}>
              <FieldInput
                field={f}
                value={cfg[f.key] ?? ""}
                onChange={(v) => setC({ ...c, config: { ...cfg, [f.key]: v } })}
              />
            </Field>
          ))}
          <Switch checked={!!c.enabled} onChange={(v) => setC({ ...c, enabled: v })} label={t("启用")} />
        </div>
        {error && <div className="error-text full">{error}</div>}
      </div>
    </Modal>
  );
}

function FieldInput({
  field: f,
  value,
  onChange,
}: {
  field: ChannelField;
  value: string;
  onChange: (v: string) => void;
}) {
  switch (f.type) {
    case "select":
      return (
        <select className="select" value={value || f.default || ""} onChange={(e) => onChange(e.target.value)}>
          {(f.options ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case "textarea":
      return (
        <textarea
          className="textarea mono"
          rows={4}
          value={value}
          placeholder={f.placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    default:
      return (
        <input
          className="input"
          type={f.type === "secret" ? "password" : f.type === "number" ? "number" : "text"}
          autoComplete={f.type === "secret" ? "new-password" : "off"}
          min={f.type === "number" ? 0 : undefined}
          value={value}
          placeholder={f.placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      );
  }
}

function translateKind(k: ChannelKind): ChannelKind {
  return {
    ...k,
    label: tServer(k.label),
    description: tServer(k.description),
    summary: tServer(k.summary),
    fields: k.fields.map((f) => ({
      ...f,
      label: tServer(f.label),
      hint: f.hint && tServer(f.hint),
      placeholder: f.placeholder && tServer(f.placeholder),
      options: f.options?.map((o) => ({ ...o, label: tServer(o.label) })),
    })),
  };
}
