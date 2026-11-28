import { Check, Eye, KeyRound, LogOut, Minus, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import type { ApiKey, CreatedApiKey, Role, User } from "../api/types";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { CopyBox } from "../components/ui/CopyBox";
import { Empty } from "../components/ui/Empty";
import { Field, FieldBlock, Segmented } from "../components/ui/Field";
import { Modal } from "../components/ui/Modal";
import { useApi } from "../hooks/useApi";
import { roleMeta, useAuth } from "../hooks/useAuth";
import { ago, dateTime } from "../lib/format";
import { setThemePref, useThemePref, type ThemePref } from "../lib/theme";

const roles: Role[] = ["admin", "viewer"];

// what each permission group may do; a string is a partial grant
const capabilities: { label: string; viewer: boolean | string }[] = [
  { label: "查看主机、监控、文件与进程、告警和分组", viewer: true },
  { label: "修改自己的密码和界面偏好", viewer: true },
  { label: "创建 API Key", viewer: "仅只读" },
  { label: "新建、修改、删除配置", viewer: false },
  { label: "编辑状态页外观与自定义代码", viewer: false },
  { label: "查看通知渠道设置、推送 Token 和请求头", viewer: false },
  { label: "管理账户与权限组", viewer: false },
];

type Tab = "account" | "members" | "keys";

function Avatar({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  return <span className={`st-avatar ${size}`}>{name.slice(0, 1)}</span>;
}

// Row is one setting: what it is on the left, its control on the right.
function Row({ label, hint, children }: { label: string; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="st-row">
      <div className="st-row-text">
        <div className="st-row-label">{label}</div>
        {hint && <div className="st-row-hint">{hint}</div>}
      </div>
      {children && <div className="st-row-control">{children}</div>}
    </div>
  );
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="st-section">
      <div className="st-section-head">
        <h2 className="st-section-title">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function SettingsPage() {
  const { isAdmin } = useAuth();
  const [params, setParams] = useSearchParams();
  const tabs: { value: Tab; label: string }[] = [
    { value: "account", label: "账户" },
    ...(isAdmin ? [{ value: "members" as Tab, label: "成员与权限" }] : []),
    { value: "keys", label: "API Key" },
  ];
  const requested = params.get("tab") as Tab | null;
  const tab = tabs.some((t) => t.value === requested) ? requested! : "account";

  return (
    <div className="page st-page">
      <h1 className="page-title">设置</h1>
      <nav className="st-tabs" aria-label="设置分类">
        {tabs.map((t) => (
          <button
            key={t.value}
            type="button"
            className={`st-tab ${tab === t.value ? "on" : ""}`}
            aria-current={tab === t.value ? "page" : undefined}
            onClick={() => setParams(t.value === "account" ? {} : { tab: t.value }, { replace: true })}
          >
            {t.label}
          </button>
        ))}
      </nav>
      <div className="st-body" key={tab}>
        {tab === "account" && <AccountTab />}
        {tab === "members" && isAdmin && <MembersTab />}
        {tab === "keys" && <KeysTab />}
      </div>
    </div>
  );
}

function AccountTab() {
  const { user, logout } = useAuth();
  if (!user) {
    return null;
  }
  return (
    <>
      <div className="st-identity">
        <Avatar name={user.username} size="lg" />
        <div className="st-identity-main">
          <div className="st-identity-name">{user.username}</div>
          <div className="st-identity-role">
            {roleMeta[user.role]?.label}
            <span className="st-dot" />
            {user.role === "admin" ? "可以修改所有配置" : "可以查看，不能修改配置"}
          </div>
        </div>
        <button type="button" className="btn btn-ghost" onClick={() => void logout()}>
          <LogOut size={14} />
          退出登录
        </button>
      </div>

      <Section title="安全">
        <PasswordRow />
      </Section>

      <Section title="外观">
        <Row label="配色" hint="只对这个浏览器生效。公开状态页使用它自己的主题。">
          <ThemePicker />
        </Row>
      </Section>
    </>
  );
}

function ThemePicker() {
  const pref = useThemePref();
  const options: { value: ThemePref; label: string }[] = [
    { value: "system", label: "跟随系统" },
    { value: "dark", label: "深色" },
    { value: "light", label: "浅色" },
  ];
  return (
    <div className="st-themes" role="radiogroup" aria-label="配色">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={pref === o.value}
          className={`st-theme ${pref === o.value ? "on" : ""}`}
          onClick={() => setThemePref(o.value)}
        >
          <span className={`st-swatch ${o.value}`} aria-hidden>
            <span className="st-swatch-half dark">
              <i />
              <b />
              <b />
            </span>
            <span className="st-swatch-half light">
              <i />
              <b />
              <b />
            </span>
          </span>
          <span className="st-theme-label">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

function PasswordRow() {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ current: "", password: "", confirm: "" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const mismatch = form.confirm !== "" && form.confirm !== form.password;

  const close = () => {
    setOpen(false);
    setForm({ current: "", password: "", confirm: "" });
    setError("");
  };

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
      close();
      toast("密码已更新，其他设备上的登录已退出");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (!open) {
    return (
      <Row label="密码" hint="修改后，除这个浏览器外的所有登录都会退出。">
        <button type="button" className="btn" onClick={() => setOpen(true)}>
          修改密码
        </button>
      </Row>
    );
  }

  return (
    <form
      className="st-row st-row-open"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="st-row-text">
        <div className="st-row-label">修改密码</div>
        <div className="st-row-hint">新密码至少 8 位。</div>
      </div>
      <div className="st-pw">
        <Field label="当前密码">
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={form.current}
            onChange={(e) => setForm({ ...form, current: e.target.value })}
          />
        </Field>
        <Field label="新密码">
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
        <div className="st-pw-actions">
          <button type="button" className="btn btn-ghost" onClick={close}>
            取消
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={saving || !form.current || !form.password || !form.confirm}
          >
            {saving ? "保存中…" : "更新密码"}
          </button>
        </div>
      </div>
    </form>
  );
}

function MembersTab() {
  const { user: me } = useAuth();
  const confirm = useConfirm();
  const toast = useToast();
  const users = useApi<User[]>("/api/users");
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState<User | null>(null);
  const list = users.data ?? [];
  const count = (r: Role) => list.filter((u) => u.role === r).length;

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
    <>
      <Section
        title="成员"
        aside={
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
            <Plus size={13} />
            添加成员
          </button>
        }
      >
        <div className="st-list">
          {list.map((u) => {
            const self = u.id === me?.id;
            return (
              <div key={u.id} className="st-item st-member">
                <Avatar name={u.username} />
                <div className="st-item-main">
                  <div className="st-item-title">
                    <span className="ellipsis">{u.username}</span>
                    {self && <span className="st-you">你</span>}
                  </div>
                  <div className="st-item-sub">
                    {u.last_login_at ? `${ago(u.last_login_at)}登录` : "从未登录"}
                    {u.sessions ? (
                      <>
                        <span className="st-dot" />
                        {u.sessions} 个会话
                      </>
                    ) : null}
                  </div>
                </div>
                <div className="st-member-role">
                  {self ? (
                    <span className="st-role-fixed" data-tip="不能修改自己的权限组">
                      {roleMeta[u.role]?.label}
                    </span>
                  ) : (
                    <select
                      className="select select-sm"
                      value={u.role}
                      onChange={(e) => void setRole(u, e.target.value as Role)}
                      aria-label={`${u.username} 的权限组`}
                    >
                      {roles.map((r) => (
                        <option key={r} value={r}>
                          {roleMeta[r].label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="st-item-actions">
                  {!self && (
                    <>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-sm"
                        onClick={() => setResetting(u)}
                        data-tip="重置密码"
                        aria-label="重置密码"
                      >
                        <KeyRound size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-sm"
                        onClick={() => signOut(u)}
                        disabled={!u.sessions}
                        data-tip="退出所有登录"
                        aria-label="退出所有登录"
                      >
                        <LogOut size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-sm"
                        onClick={() => remove(u)}
                        data-tip="删除"
                        aria-label="删除账户"
                      >
                        <Trash2 size={13} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Section>

      <Section title="权限组">
        <p className="st-note">只有两个固定的权限组，新成员默认是只读成员。调整立即生效；你不能修改自己的权限组，所以始终至少有一位管理员。</p>
        <div className="st-matrix" role="table">
          <div className="st-matrix-row head" role="row">
            <span role="columnheader" />
            {roles.map((r) => (
              <span key={r} role="columnheader">
                {r === "admin" ? <ShieldCheck size={13} /> : <Eye size={13} />}
                {roleMeta[r].label}
                <em>{count(r)}</em>
              </span>
            ))}
          </div>
          {capabilities.map((c) => (
            <div key={c.label} className="st-matrix-row" role="row">
              <span role="cell">{c.label}</span>
              {roles.map((r) => {
                const grant = r === "admin" ? true : c.viewer;
                return (
                  <span key={r} role="cell" className={grant ? "yes" : "no"}>
                    {typeof grant === "string" ? (
                      <small>{grant}</small>
                    ) : grant ? (
                      <Check size={14} aria-label="可以" />
                    ) : (
                      <Minus size={14} aria-label="不可以" />
                    )}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </Section>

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
    </>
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
      crumb="成员"
      title={user ? `重置 ${user.username} 的密码` : "添加成员"}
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

function expiry(k: ApiKey): ReactNode {
  if (!k.expires_at) {
    return <span className="muted">永不过期</span>;
  }
  if (k.expires_at < Date.now()) {
    return <span className="st-expired">已过期</span>;
  }
  return `${dateTime(k.expires_at)} 到期`;
}

function KeysTab() {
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

  const createButton = (
    <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
      <Plus size={13} />
      创建 Key
    </button>
  );

  return (
    <>
      <p className="st-lead">
        脚本和第三方集成用 Key 调用 REST API，请求时带上 <code>Authorization: Bearer &lt;key&gt;</code>。Key
        继承创建者的权限组，不能用来管理账户或其他 Key。
      </p>
      <Section
        title={isAdmin ? "所有 Key" : "我的 Key"}
        aside={list.length > 0 ? createButton : undefined}
      >
        {list.length === 0 ? (
          <div className="st-empty">
            <Empty
              icon={<KeyRound size={16} />}
              title="还没有 API Key"
              hint="建议每个用途单独建一个，例如 Grafana、部署脚本，方便单独吊销。"
              action={createButton}
            />
          </div>
        ) : (
          <div className="st-list">
            {list.map((k) => (
              <div key={k.id} className="st-item st-key">
                <div className="st-item-main">
                  <div className="st-item-title">
                    <span className="ellipsis">{k.name}</span>
                    <code className="st-prefix">{k.prefix}…</code>
                  </div>
                  <div className="st-item-sub">
                    {isAdmin && (
                      <>
                        {k.username}
                        <span className="st-dot" />
                      </>
                    )}
                    {dateTime(k.created_at)} 创建
                    <span className="st-dot" />
                    {k.last_used_at ? `${ago(k.last_used_at)}使用` : "从未使用"}
                  </div>
                </div>
                <div className="st-key-expiry">{expiry(k)}</div>
                <div className="st-item-actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => revoke(k)}>
                    吊销
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Section>
      {creating && <KeyModal onClose={() => setCreating(false)} onCreated={() => void keys.reload()} />}
    </>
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
