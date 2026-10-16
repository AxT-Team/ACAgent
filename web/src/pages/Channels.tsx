import { Mail, Pencil, Plus, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { api } from "../api/client";
import type { Channel } from "../api/types";
import { Badge } from "../components/ui/Badge";
import { Empty } from "../components/ui/Empty";
import { Field } from "../components/ui/Field";
import { Modal } from "../components/ui/Modal";
import { useApi } from "../hooks/useApi";

const fields: Record<Channel["type"], { key: string; label: string; secret?: boolean; hint?: string }[]> = {
  telegram: [
    { key: "bot_token", label: "Bot Token", secret: true },
    { key: "chat_id", label: "Chat ID" },
    {
      key: "api_base",
      label: "API 地址",
      hint: "可选，默认 https://api.telegram.org",
    },
  ],
  email: [
    { key: "host", label: "SMTP 服务器" },
    { key: "port", label: "端口", hint: "留空按加密方式自动选择" },
    { key: "username", label: "用户名" },
    { key: "password", label: "密码", secret: true },
    { key: "from", label: "发件人" },
    { key: "to", label: "收件人", hint: "多个用逗号分隔" },
  ],
};

export function ChannelsPage() {
  const channels = useApi<Channel[]>("/api/channels");
  const [editing, setEditing] = useState<Partial<Channel> | null>(null);
  const [testing, setTesting] = useState<Record<number, string>>({});

  const test = async (c: Channel) => {
    setTesting({ ...testing, [c.id]: "发送中…" });
    try {
      await api.post(`/api/channels/${c.id}/test`);
      setTesting((t) => ({ ...t, [c.id]: "发送成功" }));
    } catch (err) {
      setTesting((t) => ({ ...t, [c.id]: `失败：${(err as Error).message}` }));
    }
  };

  const remove = async (c: Channel) => {
    if (window.confirm(`删除渠道 ${c.name}？`)) {
      await api.del(`/api/channels/${c.id}`);
      void channels.reload();
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">(05) — Channels</div>
          <h1 className="page-title">通知渠道</h1>
          <p className="page-sub">支持 Telegram Bot 和 SMTP 邮件，失败会自动重试</p>
        </div>
        <button className="btn btn-primary" onClick={() => setEditing({ type: "telegram", enabled: true, config: {} })}>
          <Plus size={16} /> 添加渠道
        </button>
      </div>

      <div className="grid grid-3">
        {(channels.data ?? []).length === 0 && (
          <div className="card" style={{ gridColumn: "1 / -1" }}>
            <Empty icon={<Send size={18} />} title="还没有通知渠道" hint="添加 Telegram 或邮件后，告警会发送到这里" />
          </div>
        )}
        {channels.data?.map((c) => (
          <div className="card card-body" key={c.id}>
            <div className="row">
              <div className={`icon-box ${c.type === "telegram" ? "tone-blue" : "tone-violet"}`}>
                {c.type === "telegram" ? <Send size={18} /> : <Mail size={18} />}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong className="ellipsis">{c.name}</strong>
                <div className="small muted">
                  {c.type === "telegram" ? `Chat ${c.config.chat_id ?? "-"}` : c.config.to}
                </div>
              </div>
              <Badge tone={c.enabled ? "green" : "gray"}>{c.enabled ? "启用" : "停用"}</Badge>
            </div>
            <div className="row between" style={{ marginTop: 16 }}>
              <span className="small muted ellipsis">{testing[c.id] ?? ""}</span>
              <div className="row">
                <button className="btn btn-sm" onClick={() => test(c)}>
                  发送测试
                </button>
                <button className="btn btn-ghost btn-icon" onClick={() => setEditing(c)}>
                  <Pencil size={15} />
                </button>
                <button className="btn btn-ghost btn-icon" onClick={() => remove(c)}>
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {editing && (
        <ChannelModal channel={editing} onClose={() => setEditing(null)} onSaved={() => void channels.reload()} />
      )}
    </div>
  );
}

function ChannelModal({
  channel,
  onClose,
  onSaved,
}: {
  channel: Partial<Channel>;
  onClose: () => void;
  onSaved: () => void;
}) {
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
      onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Modal
      open
      title={c.id ? "编辑渠道" : "添加渠道"}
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
            value={c.name ?? ""}
            onChange={(e) => setC({ ...c, name: e.target.value })}
            autoFocus
          />
        </Field>
        <Field label="类型">
          <select
            className="select"
            value={type}
            onChange={(e) =>
              setC({
                ...c,
                type: e.target.value as Channel["type"],
                config: {},
              })
            }
            disabled={!!c.id}
          >
            <option value="telegram">Telegram</option>
            <option value="email">邮件 (SMTP)</option>
          </select>
        </Field>
        {fields[type].map((f) => (
          <Field key={f.key} label={f.label} hint={f.hint}>
            <input
              className="input"
              type={f.secret ? "password" : "text"}
              value={cfg[f.key] ?? ""}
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
        <label className="check full">
          <input type="checkbox" checked={!!c.enabled} onChange={(e) => setC({ ...c, enabled: e.target.checked })} />
          启用
        </label>
        {error && <div className="error-text full">{error}</div>}
      </div>
    </Modal>
  );
}
