import { Mail, Pencil, Plus, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { api } from "../api/client";
import type { Channel } from "../api/types";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { Empty } from "../components/ui/Empty";
import { Field } from "../components/ui/Field";
import { Modal } from "../components/ui/Modal";
import { Switch } from "../components/ui/Switch";
import { useApi } from "../hooks/useApi";

type ChannelType = Channel["type"];

const fields: Record<
  ChannelType,
  { key: string; label: string; secret?: boolean; hint?: string; placeholder?: string }[]
> = {
  telegram: [
    { key: "bot_token", label: "Bot Token", secret: true, placeholder: "123456:ABC-DEF…" },
    { key: "chat_id", label: "Chat ID", placeholder: "-1001234567890" },
    {
      key: "api_base",
      label: "API 地址",
      hint: "可选，默认 https://api.telegram.org",
      placeholder: "https://api.telegram.org",
    },
  ],
  email: [
    { key: "host", label: "SMTP 服务器", placeholder: "smtp.example.com" },
    { key: "port", label: "端口", hint: "留空按加密方式自动选择" },
    { key: "username", label: "用户名" },
    { key: "password", label: "密码", secret: true },
    { key: "from", label: "发件人", placeholder: "ACAgent <alert@example.com>" },
    { key: "to", label: "收件人", hint: "多个用逗号分隔" },
  ],
};

const typeMeta: Record<ChannelType, { label: string; desc: string; icon: typeof Send }> = {
  telegram: { label: "Telegram", desc: "通过 Bot 发送到个人或群组", icon: Send },
  email: { label: "邮件", desc: "通过 SMTP 发送", icon: Mail },
};

type TestState = { state: "sending" | "ok" | "error"; text: string };

export function ChannelsPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const channels = useApi<Channel[]>("/api/channels");
  const [editing, setEditing] = useState<Partial<Channel> | null>(null);
  const [tests, setTests] = useState<Record<number, TestState>>({});
  const list = channels.data ?? [];

  const create = (type: ChannelType) => setEditing({ type, enabled: true, config: {} });

  const test = async (c: Channel) => {
    setTests((t) => ({ ...t, [c.id]: { state: "sending", text: "发送中…" } }));
    try {
      await api.post(`/api/channels/${c.id}/test`);
      setTests((t) => ({ ...t, [c.id]: { state: "ok", text: "测试消息已发送" } }));
      toast(`已向 ${c.name} 发送测试消息`);
    } catch (err) {
      const message = (err as Error).message;
      setTests((t) => ({ ...t, [c.id]: { state: "error", text: message } }));
      toast(`${c.name} 发送失败`, "error");
    }
  };

  const toggle = async (c: Channel) => {
    await api.put(`/api/channels/${c.id}`, { ...c, enabled: !c.enabled });
    void channels.reload();
  };

  const remove = async (c: Channel) => {
    const ok = await confirm({
      title: `删除 ${c.name}`,
      message: "使用这个渠道的告警规则将改为发送到其他启用的渠道。",
      confirm: "删除",
      danger: true,
    });
    if (ok) {
      await api.del(`/api/channels/${c.id}`);
      toast(`已删除 ${c.name}`);
      void channels.reload();
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">通知渠道</h1>
          <p className="page-sub">告警先写入待发队列再发送，失败会按退避策略重试。</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn" onClick={() => create("email")}>
            <Mail size={14} />
            添加邮件
          </button>
          <button type="button" className="btn btn-primary" onClick={() => create("telegram")}>
            <Plus size={14} />
            添加 Telegram
          </button>
        </div>
      </div>

      {list.length === 0 ? (
        <div className="card">
          <Empty
            icon={<Send size={16} />}
            title="还没有通知渠道"
            hint="添加 Telegram Bot 或 SMTP 邮箱后，告警和恢复通知会发送到这里。"
            action={
              <>
                <button type="button" className="btn" onClick={() => create("email")}>
                  添加邮件
                </button>
                <button type="button" className="btn btn-primary" onClick={() => create("telegram")}>
                  添加 Telegram
                </button>
              </>
            }
          />
        </div>
      ) : (
        <div className="list-card">
          {list.map((c) => {
            const T = typeMeta[c.type];
            const t = tests[c.id];
            return (
              <div key={c.id} className="lrow channel-row clickable" onClick={() => setEditing(c)}>
                <div className="row" style={{ gap: 12, minWidth: 0 }}>
                  <span className="channel-icon">
                    <T.icon size={14} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="lrow-title">
                      <span className="ellipsis">{c.name}</span>
                    </div>
                    <div className="lrow-sub">{T.label}</div>
                  </div>
                </div>
                <div className="mono text-2 ellipsis hide-sm">
                  {c.type === "telegram" ? `chat ${c.config.chat_id ?? "-"}` : c.config.to || "-"}
                </div>
                <div className="small ellipsis hide-sm">
                  {t && (
                    <span
                      style={{
                        color: t.state === "error" ? "var(--red)" : t.state === "ok" ? "var(--green)" : "var(--muted)",
                      }}
                      title={t.text}
                    >
                      {t.text}
                    </span>
                  )}
                </div>
                <div onClick={(e) => e.stopPropagation()}>
                  <Switch checked={c.enabled} onChange={() => void toggle(c)} />
                </div>
                <div
                  className="row"
                  style={{ justifyContent: "flex-end", gap: 2 }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => test(c)}
                    disabled={t?.state === "sending"}
                  >
                    发送测试
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    onClick={() => setEditing(c)}
                    title="编辑"
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    onClick={() => remove(c)}
                    title="删除"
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
          onClose={() => setEditing(null)}
          onSaved={(name) => {
            toast(`已保存 ${name}`);
            void channels.reload();
          }}
        />
      )}
    </div>
  );
}

interface ChannelModalProps {
  channel: Partial<Channel>;
  onClose: () => void;
  onSaved: (name: string) => void;
}

function ChannelModal({ channel, onClose, onSaved }: ChannelModalProps) {
  const [c, setC] = useState<Partial<Channel>>(channel);
  const [error, setError] = useState("");
  const cfg = c.config ?? {};
  const type = c.type ?? "telegram";

  const save = async () => {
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
    }
  };

  return (
    <Modal
      open
      crumb="通知渠道"
      title={c.id ? c.name : `添加${typeMeta[type].label}`}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            {c.id ? "保存" : "创建"}
          </button>
        </>
      }
    >
      <div className="form">
        <div className="form-section">
          <div className="form-section-title">类型</div>
          <div className="option-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
            {(Object.keys(typeMeta) as ChannelType[]).map((t) => {
              const T = typeMeta[t];
              return (
                <button
                  key={t}
                  type="button"
                  className={`option-card ${type === t ? "on" : ""}`}
                  disabled={!!c.id && type !== t}
                  onClick={() => setC({ ...c, type: t, config: {} })}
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
          <div className="form-section-title">配置</div>
          <Field label="名称" full>
            <input
              className="input"
              value={c.name ?? ""}
              onChange={(e) => setC({ ...c, name: e.target.value })}
              placeholder={type === "telegram" ? "运维群" : "值班邮箱"}
              autoFocus
            />
          </Field>
          {fields[type].map((f) => (
            <Field key={f.key} label={f.label} hint={f.hint}>
              <input
                className="input"
                type={f.secret ? "password" : "text"}
                value={cfg[f.key] ?? ""}
                placeholder={f.placeholder}
                onChange={(e) => setC({ ...c, config: { ...cfg, [f.key]: e.target.value } })}
              />
            </Field>
          ))}
          {type === "email" && (
            <Field label="加密方式">
              <select
                className="select"
                value={cfg.security ?? "starttls"}
                onChange={(e) => setC({ ...c, config: { ...cfg, security: e.target.value } })}
              >
                <option value="starttls">STARTTLS (587)</option>
                <option value="tls">SSL/TLS (465)</option>
                <option value="none">不加密 (25)</option>
              </select>
            </Field>
          )}
          <Switch checked={!!c.enabled} onChange={(v) => setC({ ...c, enabled: v })} label="启用" />
        </div>
        {error && <div className="error-text full">{error}</div>}
      </div>
    </Modal>
  );
}
