import { Check, Eye, KeyRound, LogOut, Minus, Plus, ShieldCheck, Trash2, UserRound } from "lucide-react";
import { useState, type ReactNode } from "react";
import { api } from "../api/client";
import type { ApiKey, CreatedApiKey, Role, User } from "../api/types";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { Badge } from "../components/ui/Badge";
import { CopyBox } from "../components/ui/CopyBox";
import { Field, FieldBlock, Segmented } from "../components/ui/Field";
import { Modal } from "../components/ui/Modal";
import { useApi } from "../hooks/useApi";
import { roleMeta, useAuth } from "../hooks/useAuth";
import { ago, dateTime } from "../lib/format";

const roles: Role[] = ["admin", "viewer"];

// what each permission group may do, shown next to the account list
const permissions: { label: string; admin: boolean; viewer: boolean | string }[] = [
  { label: "查看主机、监控、文件与进程、告警和分组", admin: true, viewer: true },
  { label: "新建、修改、删除任何配置", admin: true, viewer: false },
  { label: "编辑状态页外观与自定义代码", admin: true, viewer: false },
  { label: "查看通知渠道设置、推送 Token、请求头", admin: true, viewer: false },
  { label: "管理账户与权限组", admin: true, viewer: false },
  { label: "修改自己的密码", admin: true, viewer: true },
  { label: "创建 API Key", admin: true, viewer: "仅只读 Key" },
];

function RoleBadge({ role }: { role: Role }) {
  return <Badge tone={role === "admin" ? "accent" : "gray"}>{roleMeta[role]?.label ?? role}</Badge>;
}

function Section({ title, desc, children }: { title: string; desc: ReactNode; children: ReactNode }) {
  return (
    <section className="set-section">
      <div className="set-aside">
        <h2 className="set-title">{title}</h2>
        <p className="set-desc">{desc}</p>
      </div>
      <div className="set-body">{children}</div>
    </section>
  );
}

export function SettingsPage() {
  const { isAdmin } = useAuth();
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">设置</h1>
          <p className="page-sub">管理登录密码、控制台账户与权限组，以及 REST API 访问密钥。</p>
        </div>
      </div>
      <AccountSection />
      <PasswordSection />
      {isAdmin && <UsersSection />}
      <KeysSection />
    </div>
  );
}

function AccountSection() {
  const { user } = useAuth();
  if (!user) {
    return null;
  }
  return (
    <Section title="我的账户" desc="当前登录的账户和它所在的权限组。权限组由管理员在“账户与权限”中设置。">
      <div className="set-list">
        <div className="set-row">
          <span className="set-icon">{user.role === "admin" ? <ShieldCheck size={15} /> : <Eye size={15} />}</span>
          <div className="set-main">
            <div className="set-name">
              {user.username}
              <RoleBadge role={user.role} />
            </div>
            <div className="set-sub">{roleMeta[user.role]?.desc}</div>
          </div>
        </div>
      </div>
    </Section>
  );
}

function PasswordSection() {
  const toast = useToast();
  const [form, setForm] = useState({ current: "", password: "", confirm: "" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const mismatch = form.confirm !== "" && form.confirm !== form.password;

  const submit = async () => {
    setError("");
    if (form.password.length < 8) {
      setError("新密码至少 8 位");
      return;
    }
    if (mismatch) {
      setError("两次输入的新密码不一致");
      return;
    }
    setSaving(true);
    try {
      await api.post("/api/auth/password", { current: form.current, password: form.password });
      setForm({ current: "", password: "", confirm: "" });
      toast("密码已更新，其他设备上的登录已退出");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Section title="修改密码" desc="更新当前账户的登录密码。保存后，除当前浏览器外的所有登录都会被退出。">
      <form
        className="set-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="当前密码">
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={form.current}
            onChange={(e) => setForm({ ...form, current: e.target.value })}
          />
        </Field>
        <Field label="新密码" hint="至少 8 位">
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </Field>
        <Field
          label="确认新密码"
          hint={mismatch ? <span style={{ color: "var(--red)" }}>两次输入不一致</span> : undefined}
        >
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            value={form.confirm}
            onChange={(e) => setForm({ ...form, confirm: e.target.value })}
          />
        </Field>
        {error && <div className="error-text">{error}</div>}
        <div>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={saving || !form.current || !form.password || !form.confirm}
          >
            更新密码
          </button>
        </div>
      </form>
    </Section>
  );
}

function UsersSection() {
  const { user: me } = useAuth();
  const confirm = useConfirm();
  const toast = useToast();
  const users = useApi<User[]>("/api/users");
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState<User | null>(null);
  const list = users.data ?? [];
  const admins = list.filter((u) => u.role === "admin").length;

  const remove = async (u: User) => {
    const ok = await confirm({
      title: `删除账户 ${u.username}`,
      message: "该账户的登录会话和它创建的 API Key 会一并失效。",
      confirm: "删除",
      danger: true,
    });
    if (ok) {
      await api.del(`/api/users/${u.id}`);
      toast(`已删除 ${u.username}`);
      void users.reload();
    }
  };

  const setRole = async (u: User, role: Role) => {
    if (role === u.role) {
      return;
    }
    if (role === "admin") {
      const ok = await confirm({
        title: `将 ${u.username} 设为管理员`,
        message: "管理员拥有全部权限，包括管理其他账户、通知渠道和状态页自定义代码。",
        confirm: "设为管理员",
      });
      if (!ok) {
        return;
      }
    }
    await api.put(`/api/users/${u.id}/role`, { role });
    toast(`${u.username} 已调整为${roleMeta[role].label}，立即生效`);
    void users.reload();
  };

  const signOut = async (u: User) => {
    const ok = await confirm({
      title: `让 ${u.username} 退出登录`,
      message: `结束该账户在所有浏览器中的 ${u.sessions ?? 0} 个登录会话，API Key 不受影响。`,
      confirm: "全部退出",
      danger: true,
    });
    if (ok) {
      await api.del(`/api/users/${u.id}/sessions`);
      toast(`${u.username} 已在所有设备上退出`);
      void users.reload();
    }
  };

  return (
    <Section
      title="账户与权限"
      desc={
        <>
          可以登录控制台的账户，分为“管理员”和“只读成员”两个权限组。调整权限组立即生效，不需要重新登录。
          不能修改自己的权限组，所以始终至少保留一位管理员。
        </>
      }
    >
      <div className="perm-table">
        <div className="perm-row perm-head">
          <span>权限</span>
          <span>{roleMeta.admin.label}</span>
          <span>{roleMeta.viewer.label}</span>
        </div>
        {permissions.map((p) => (
          <div key={p.label} className="perm-row">
            <span>{p.label}</span>
            <span>{p.admin ? <Check size={14} className="perm-yes" /> : <Minus size={14} className="perm-no" />}</span>
            <span>
              {typeof p.viewer === "string" ? (
                <span className="small text-2">{p.viewer}</span>
              ) : p.viewer ? (
                <Check size={14} className="perm-yes" />
              ) : (
                <Minus size={14} className="perm-no" />
              )}
            </span>
          </div>
        ))}
      </div>

      <div className="set-list">
        {list.map((u) => {
          const self = u.id === me?.id;
          const activity = [
            u.last_login_at ? `${ago(u.last_login_at)}登录` : "从未登录",
            u.sessions ? `${u.sessions} 个活跃会话` : "",
            u.created_at ? `创建于 ${dateTime(u.created_at)}` : "",
          ].filter(Boolean);
          return (
            <div key={u.id} className="set-row">
              <span className="set-icon">
                {u.role === "admin" ? <ShieldCheck size={15} /> : <UserRound size={15} />}
              </span>
              <div className="set-main">
                <div className="set-name">
                  {u.username}
                  <RoleBadge role={u.role} />
                  {self && <Badge tone="blue">当前账户</Badge>}
                </div>
                <div className="set-sub">{activity.join(" · ")}</div>
              </div>
              {!self && (
                <div className="set-actions">
                  <select
                    className="select select-sm"
                    value={u.role}
                    onChange={(e) => void setRole(u, e.target.value as Role)}
                    aria-label="权限组"
                  >
                    {roles.map((r) => (
                      <option key={r} value={r}>
                        {roleMeta[r].label}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="btn btn-sm" onClick={() => setResetting(u)}>
                    重置密码
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    onClick={() => signOut(u)}
                    disabled={!u.sessions}
                    data-tip="退出所有登录"
                  >
                    <LogOut size={13} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    onClick={() => remove(u)}
                    data-tip="删除"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="row" style={{ gap: 12 }}>
        <button type="button" className="btn" onClick={() => setCreating(true)}>
          <Plus size={14} />
          添加账户
        </button>
        <span className="muted small">
          {list.length} 个账户 · {admins} 位管理员 · {list.length - admins} 位只读成员
        </span>
      </div>

      {creating && (
        <UserModal
          onClose={() => setCreating(false)}
          onSaved={(name) => {
            toast(`已创建账户 ${name}`);
            void users.reload();
          }}
        />
      )}
      {resetting && (
        <UserModal
          user={resetting}
          onClose={() => setResetting(null)}
          onSaved={(name) => {
            toast(`已重置 ${name} 的密码，其登录已全部退出`);
            void users.reload();
          }}
        />
      )}
    </Section>
  );
}

function UserModal({ user, onClose, onSaved }: { user?: User; onClose: () => void; onSaved: (name: string) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("viewer");
  const [error, setError] = useState("");

  const save = async () => {
    try {
      if (user) {
        await api.put(`/api/users/${user.id}/password`, { password });
        onSaved(user.username);
      } else {
        await api.post("/api/users", { username, password, role });
        onSaved(username);
      }
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Modal
      open
      size={user ? "small" : undefined}
      crumb="账户"
      title={user ? `重置 ${user.username} 的密码` : "添加账户"}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            {user ? "重置" : "创建"}
          </button>
        </>
      }
    >
      <div className="set-form">
        {!user && (
          <Field label="用户名" hint="2–32 位字母、数字、下划线、点或短横线">
            <input className="input" value={username} autoFocus onChange={(e) => setUsername(e.target.value)} />
          </Field>
        )}
        <Field label={user ? "新密码" : "密码"} hint={user ? "至少 8 位，重置后该账户的登录会全部退出" : "至少 8 位"}>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            autoFocus={!!user}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {!user && (
          <FieldBlock label="权限组">
            <div className="option-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
              {roles.map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`option-card ${role === r ? "on" : ""}`}
                  onClick={() => setRole(r)}
                >
                  {r === "admin" ? <ShieldCheck size={16} /> : <Eye size={16} />}
                  <div>
                    <div className="t">{roleMeta[r].label}</div>
                    <div className="d">{roleMeta[r].desc}</div>
                  </div>
                </button>
              ))}
            </div>
          </FieldBlock>
        )}
        {error && <div className="error-text">{error}</div>}
      </div>
    </Modal>
  );
}

function KeysSection() {
  const confirm = useConfirm();
  const toast = useToast();
  const { isAdmin } = useAuth();
  const keys = useApi<ApiKey[]>("/api/keys");
  const [creating, setCreating] = useState(false);
  const list = keys.data ?? [];

  const revoke = async (k: ApiKey) => {
    const ok = await confirm({
      title: `吊销 ${k.name}`,
      message: "使用这个 Key 的脚本和集成会立即无法访问 API。",
      confirm: "吊销",
      danger: true,
    });
    if (ok) {
      await api.del(`/api/keys/${k.id}`);
      toast(`已吊销 ${k.name}`);
      void keys.reload();
    }
  };

  return (
    <Section
      title="API Key"
      desc={
        <>
          用于脚本和第三方集成访问 REST API，请求时带上 <span className="mono">Authorization: Bearer &lt;key&gt;</span>
          。Key 继承创建者的权限组，只读成员创建的 Key 也是只读的；API Key 不能管理账户和其他 Key。
          {isAdmin ? "这里列出所有账户的 Key。" : "这里只列出你自己的 Key。"}
        </>
      }
    >
      {list.length > 0 && (
        <div className="set-list">
          {list.map((k) => {
            const expired = k.expires_at > 0 && k.expires_at < Date.now();
            return (
              <div key={k.id} className="set-row">
                <span className="set-icon">
                  <KeyRound size={15} />
                </span>
                <div className="set-main">
                  <div className="set-name">
                    {k.name}
                    <span className="mono muted small">{k.prefix}…</span>
                    {expired && <Badge tone="red">已过期</Badge>}
                  </div>
                  <div className="set-sub">
                    {k.username} 创建于 {dateTime(k.created_at)} ·{" "}
                    {k.last_used_at ? `${ago(k.last_used_at)}使用` : "从未使用"}
                    {" · "}
                    {k.expires_at ? (expired ? "已过期" : `${dateTime(k.expires_at)} 过期`) : "永不过期"}
                  </div>
                </div>
                <div className="set-actions">
                  <button type="button" className="btn btn-sm" onClick={() => revoke(k)}>
                    吊销
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <div>
        <button type="button" className="btn" onClick={() => setCreating(true)}>
          <Plus size={14} />
          创建 API Key
        </button>
      </div>
      {creating && <KeyModal onClose={() => setCreating(false)} onCreated={() => void keys.reload()} />}
    </Section>
  );
}

function KeyModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState("");
  const [days, setDays] = useState("0");
  const [created, setCreated] = useState<CreatedApiKey | null>(null);
  const [error, setError] = useState("");

  const save = async () => {
    try {
      const res = await api.post<CreatedApiKey>("/api/keys", { name, expires_days: Number(days) });
      setCreated(res);
      onCreated();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  if (created) {
    return (
      <Modal
        open
        crumb="API Key"
        title={`${created.api_key.name} 已创建`}
        onClose={onClose}
        footer={
          <button type="button" className="btn btn-primary" onClick={onClose}>
            完成
          </button>
        }
      >
        <div className="set-form">
          <div className="set-once">
            <ShieldCheck size={15} />
            这个 Key 只显示这一次，请立即复制并妥善保存。
          </div>
          <CopyBox text={created.key} />
          <FieldBlock label="示例">
            <CopyBox text={`curl -H "Authorization: Bearer ${created.key}" ${window.location.origin}/api/agents`} />
          </FieldBlock>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open
      size="small"
      crumb="API Key"
      title="创建 API Key"
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={!name.trim()}>
            创建
          </button>
        </>
      }
    >
      <div className="set-form">
        <Field label="名称" hint="用来区分用途，例如 Grafana、部署脚本">
          <input className="input" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
        </Field>
        <FieldBlock label="有效期">
          <Segmented
            value={days}
            onChange={setDays}
            options={[
              { value: "0", label: "永不过期" },
              { value: "30", label: "30 天" },
              { value: "90", label: "90 天" },
              { value: "365", label: "1 年" },
            ]}
          />
        </FieldBlock>
        {error && <div className="error-text">{error}</div>}
      </div>
    </Modal>
  );
}
