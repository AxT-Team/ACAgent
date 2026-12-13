import {
  BookOpen,
  Check,
  Eye,
  Code,
  Eraser,
  KeyRound,
  LogOut,
  Minus,
  Globe2,
  PackageOpen,
  Plus,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../api/client";
import type { About, Agent, ApiKey, CreatedApiKey, DatabaseInfo, Retention, Role, User } from "../api/types";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { CopyBox } from "../components/ui/CopyBox";
import { Empty } from "../components/ui/Empty";
import { Field, FieldBlock, Segmented } from "../components/ui/Field";
import { Modal } from "../components/ui/Modal";
import { LogoMark } from "../components/ui/Logo";
import { useApi } from "../hooks/useApi";
import { roleMeta, useAuth } from "../hooks/useAuth";
import { ago, bytes, dateTime, duration } from "../lib/format";
import { lang, languages, setLang, t, type Lang } from "../i18n";
import { tx } from "../i18n/tx";

const roles: Role[] = ["admin", "viewer"];

// what each permission group may do; a string is a partial grant
const capabilities: { label: string; viewer: boolean | string }[] = [
  { label: t("查看主机、监控、文件与进程、告警和分组"), viewer: true },
  { label: t("修改自己的密码和界面偏好"), viewer: true },
  { label: t("创建 API Key"), viewer: t("仅只读") },
  { label: t("新建、修改、删除配置"), viewer: false },
  { label: t("编辑状态页外观与自定义代码"), viewer: false },
  { label: t("查看通知渠道设置、推送 Token 和请求头"), viewer: false },
  { label: t("管理账户与权限组"), viewer: false },
];

function Avatar({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  return <span className={`sx-avatar ${size}`}>{name.slice(0, 1)}</span>;
}

const repo = "https://github.com/AxT-Team/ACAgent";

export function SettingsPage() {
  const { user, isAdmin, logout } = useAuth();
  const users = useApi<User[]>(isAdmin ? "/api/users" : null);
  const keys = useApi<ApiKey[]>("/api/keys");
  const about = useApi<About>("/api/about");
  const [changing, setChanging] = useState(false);
  const members = users.data ?? [];
  const keyList = keys.data ?? [];
  if (!user) {
    return null;
  }
  const self = members.find((u) => u.id === user.id);
  const expired = keyList.filter((k) => k.expires_at && k.expires_at < Date.now()).length;

  const facts: { label: string; value: ReactNode; foot: ReactNode }[] = [];
  if (isAdmin) {
    facts.push({
      label: t("成员"),
      value: members.length,
      foot: t("{0} 位管理员", members.filter((u) => u.role === "admin").length),
    });
    facts.push({
      label: t("登录会话"),
      value: members.reduce((n, u) => n + (u.sessions ?? 0), 0),
      foot: self?.sessions ? t("其中 {0} 个是你的", self.sessions) : t("所有成员合计"),
    });
  }
  facts.push({
    label: isAdmin ? "API Key" : t("我的 API Key"),
    value: keyList.length,
    foot: expired > 0 ? <span className="sx-bad">{t("{0} 个已过期", expired)}</span> : t("都在有效期内"),
  });
  facts.push({
    label: t("面板版本"),
    value: <span className="sx-fact-text">{about.data?.version ?? "—"}</span>,
    foot: about.data ? t("已运行 {0}", uptime(about.data.started_at)) : t("正在读取"),
  });

  return (
    <div className="page sx-page">
      <div className="page-head page-head-row">
        <div>
          <h1 className="page-title">{t("设置")}</h1>
          <p className="page-sub">{isAdmin ? t("账户、成员、API Key、数据库和面板信息") : t("账户、API Key 和面板信息")}</p>
        </div>
      </div>

      <section className="sx-hero" aria-label={t("账户")}>
        <div className="sx-me">
          <Avatar name={user.username} size="lg" />
          <div className="sx-me-main">
            <div className="sx-me-name">
              <span className="ellipsis">{user.username}</span>
              <span className={`sx-role ${user.role}`}>{roleMeta[user.role]?.label}</span>
            </div>
            <div className="sx-me-sub">
              {user.role === "admin" ? t("可以修改所有配置") : t("可以查看，不能修改配置")}
              {self?.last_login_at ? t(" · {0}登录", ago(self.last_login_at)) : ""}
            </div>
          </div>
          <div className="sx-me-actions">
            <button type="button" className="btn" onClick={() => setChanging(true)}>
              <KeyRound size={14} />
              {t("修改密码")}
            </button>
            <button type="button" className="btn" onClick={() => void logout()}>
              <LogOut size={14} />
              {t("退出登录")}
            </button>
          </div>
        </div>
        <div className={`sx-facts n${facts.length}`}>
          {facts.map((f) => (
            <div key={f.label} className="sx-fact">
              <div className="sx-fact-label">{f.label}</div>
              <div className="sx-fact-value">{f.value}</div>
              <div className="sx-fact-foot">{f.foot}</div>
            </div>
          ))}
        </div>
      </section>

      {isAdmin && <Members list={members} reload={() => void users.reload()} />}
      <Keys list={keyList} reload={() => void keys.reload()} />
      {isAdmin && <Database />}
      <Language isAdmin={isAdmin} notifyLang={about.data?.notify_lang} reload={() => void about.reload()} />

      <div className={`sx-bottom ${isAdmin ? "" : "solo"}`}>
        {isAdmin && <Roles list={members} />}
        <AboutPanel about={about.data} />
      </div>

      {changing && <PasswordModal onClose={() => setChanging(false)} />}
    </div>
  );
}

function uptime(startedAt: number): string {
  return duration(Math.max(60, Math.floor((Date.now() - startedAt) / 1000)));
}

// Block is a titled part of the page: the heading sits on the page itself
// and what follows is not boxed in.
function Block({
  title,
  count,
  note,
  action,
  children,
}: {
  title: string;
  count?: number;
  note?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="sx-block">
      <header className="sx-block-head">
        <h2 className="sx-block-title">
          {title}
          {count !== undefined && <span className="sx-block-count">{count}</span>}
        </h2>
        {note && <p className="sx-block-note">{note}</p>}
        {action && <div className="sx-block-action">{action}</div>}
      </header>
      {children}
    </section>
  );
}

function Language({ isAdmin, notifyLang, reload }: { isAdmin: boolean; notifyLang?: Lang; reload: () => void }) {
  const toast = useToast();
  const options = languages.map((l) => ({ value: l.value, label: l.label }));
  const saveNotify = async (next: Lang) => {
    try {
      await api.put("/api/notify-lang", { lang: next });
      toast(t("已切换通知语言"));
      reload();
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };
  return (
    <Block title={t("语言")}>
      <div className="sx-db sx-lang">
        <FieldBlock label={t("界面语言")} hint={t("只影响这个浏览器，切换后页面会刷新")}>
          <Segmented value={lang} onChange={(v) => v !== lang && setLang(v)} options={options} />
        </FieldBlock>
        {isAdmin && (
          <FieldBlock label={t("通知语言")} hint={t("告警、恢复和测试通知使用的语言")}>
            <Segmented value={notifyLang ?? "zh-CN"} onChange={(v) => void saveNotify(v)} options={options} />
          </FieldBlock>
        )}
      </div>
    </Block>
  );
}

function AboutPanel({ about }: { about: About | null }) {
  const agents = useApi<Agent[]>("/api/agents");
  const versions = new Map<string, number>();
  for (const a of agents.data ?? []) {
    const v = a.version || t("未知");
    versions.set(v, (versions.get(v) ?? 0) + 1);
  }
  const spread = [...versions.entries()].sort((a, b) => b[1] - a[1]);
  return (
    <Block title={t("关于")}>
      <div className="sx-about">
        <div className="sx-about-brand">
          <span className="sx-about-mark">
            <LogoMark size={26} />
          </span>
          <div className="sx-about-id">
            <div className="sx-about-name">
              ACAgent
              <span className="sx-about-version">{about?.version ?? "—"}</span>
            </div>
            <div className="sx-about-tag">{t("轻量的主机监控、可用性检查和状态页")}</div>
          </div>
        </div>
        <dl className="sx-about-facts">
          <div>
            <dt>{t("面板版本")}</dt>
            <dd className="mono">{about?.version ?? "—"}</dd>
          </div>
          <div>
            <dt>{t("运行平台")}</dt>
            <dd className="mono">{about ? `${about.os}/${about.arch}` : "—"}</dd>
          </div>
          <div>
            <dt>{t("Go 版本")}</dt>
            <dd className="mono">{about?.go_version ?? "—"}</dd>
          </div>
          <div>
            <dt>{t("启动时间")}</dt>
            <dd>{about ? dateTime(about.started_at) : "—"}</dd>
          </div>
          <div className="wide">
            <dt>{t("主机 Agent")}</dt>
            <dd>
              {spread.length === 0 ? (
                <span className="muted">{t("还没有主机")}</span>
              ) : (
                <span className="sx-versions">
                  {spread.map(([v, n]) => (
                    <span key={v} className="sx-version">
                      <span className="mono">{v}</span>
                      <em>{t("{0} 台", n)}</em>
                    </span>
                  ))}
                </span>
              )}
            </dd>
          </div>
        </dl>
        <div className="sx-about-links">
          <a href={repo} target="_blank" rel="noreferrer noopener">
            <Code size={13} />
            {t("源代码")}
          </a>
          <a href={`${repo}/blob/main/docs/PLUGINS.md`} target="_blank" rel="noreferrer noopener">
            <BookOpen size={13} />
            {t("插件开发")}
          </a>
          <a href={`${repo}/blob/main/docs/SECURITY.md`} target="_blank" rel="noreferrer noopener">
            <ShieldCheck size={13} />
            {t("安全说明")}
          </a>
          <a href="https://db-ip.com" target="_blank" rel="noreferrer noopener">
            <Globe2 size={13} />
            {t("IP 地理位置数据：DB-IP")}
          </a>
        </div>
      </div>
    </Block>
  );
}

function PasswordModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ current: "", password: "", confirm: "" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const mismatch = form.confirm !== "" && form.confirm !== form.password;

  const submit = async () => {
    setError("");
    if (form.password.length < 8) {
      setError(t("新密码至少 8 位"));
      return;
    }
    if (mismatch) {
      setError(t("两次输入的新密码不一致"));
      return;
    }
    setSaving(true);
    try {
      await api.post("/api/auth/password", { current: form.current, password: form.password });
      onClose();
      toast(t("密码已更新，其他设备上的登录已退出"));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      size="small"
      crumb={t("账户")}
      title={t("修改密码")}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("取消")}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving || !form.current || !form.password || !form.confirm}
            onClick={() => void submit()}
          >
            {saving ? t("保存中…") : t("更新密码")}
          </button>
        </>
      }
    >
      <div className="set-form">
        <Field label={t("当前密码")}>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={form.current}
            onChange={(e) => setForm({ ...form, current: e.target.value })}
          />
        </Field>
        <Field label={t("新密码")} hint={t("至少 8 位。修改后，其他设备上的登录都会退出。")}>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </Field>
        <Field
          label={t("确认新密码")}
          hint={mismatch ? <span style={{ color: "var(--red)" }}>{t("两次输入不一致")}</span> : undefined}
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
      </div>
    </Modal>
  );
}

function Members({ list, reload }: { list: User[]; reload: () => void }) {
  const { user: me } = useAuth();
  const confirm = useConfirm();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState<User | null>(null);

  const remove = async (u: User) => {
    const ok = await confirm({
      title: t("删除账户 {0}", u.username),
      message: t("该账户的登录会话和它创建的 API Key 会一并失效。"),
      confirm: t("删除"),
      danger: true,
    });
    if (ok) {
      await api.del(`/api/users/${u.id}`);
      toast(t("已删除 {0}", u.username));
      reload();
    }
  };

  const setRole = async (u: User, role: Role) => {
    if (role === u.role) {
      return;
    }
    if (role === "admin") {
      const ok = await confirm({
        title: t("将 {0} 设为管理员", u.username),
        message: t("管理员拥有全部权限，包括管理其他账户、通知渠道和状态页自定义代码。"),
        confirm: t("设为管理员"),
      });
      if (!ok) {
        return;
      }
    }
    await api.put(`/api/users/${u.id}/role`, { role });
    toast(t("{0} 已调整为{1}，立即生效", u.username, roleMeta[role].label));
    reload();
  };

  const signOut = async (u: User) => {
    const ok = await confirm({
      title: t("让 {0} 退出登录", u.username),
      message: t("结束该账户在所有浏览器中的 {0} 个登录会话，API Key 不受影响。", u.sessions ?? 0),
      confirm: t("全部退出"),
      danger: true,
    });
    if (ok) {
      await api.del(`/api/users/${u.id}/sessions`);
      toast(t("{0} 已在所有设备上退出", u.username));
      reload();
    }
  };

  return (
    <>
      <Block
        title={t("成员")}
        count={list.length}
        action={
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
            <Plus size={13} />
            {t("添加成员")}
          </button>
        }
      >
        <div className="sx-table sx-members" role="table">
          <div className="sx-tr sx-th" role="row">
            <span role="columnheader">{t("成员")}</span>
            <span role="columnheader">{t("权限组")}</span>
            <span role="columnheader">{t("最近登录")}</span>
            <span role="columnheader">{t("会话")}</span>
            <span role="columnheader" />
          </div>
          {list.map((u) => {
            const self = u.id === me?.id;
            return (
              <div key={u.id} className="sx-tr" role="row">
                <div className="sx-who" role="cell">
                  <Avatar name={u.username} />
                  <span className="sx-who-name ellipsis">{u.username}</span>
                  {self && <span className="sx-you">{t("你")}</span>}
                </div>
                <div className="sx-cell-role" role="cell">
                  {self ? (
                    <span className="sx-role-fixed" data-tip={t("不能修改自己的权限组")}>
                      {roleMeta[u.role]?.label}
                    </span>
                  ) : (
                    <select
                      className="select select-sm"
                      value={u.role}
                      onChange={(e) => void setRole(u, e.target.value as Role)}
                      aria-label={t("{0} 的权限组", u.username)}
                    >
                      {roles.map((r) => (
                        <option key={r} value={r}>
                          {roleMeta[r].label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="sx-cell-login" role="cell" data-label={t("最近登录")}>
                  {u.last_login_at ? ago(u.last_login_at) : <span className="muted">{t("从未登录")}</span>}
                </div>
                <div className="sx-cell-sessions" role="cell" data-label={t("会话")}>
                  {u.sessions ? u.sessions : <span className="muted">0</span>}
                </div>
                <div className="sx-acts" role="cell">
                  {!self && (
                    <>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-sm"
                        onClick={() => setResetting(u)}
                        data-tip={t("重置密码")}
                        aria-label={t("重置密码")}
                      >
                        <KeyRound size={13} />
                        <span className="show-sm">{t("重置密码")}</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-sm"
                        onClick={() => signOut(u)}
                        disabled={!u.sessions}
                        data-tip={t("退出所有登录")}
                        aria-label={t("退出所有登录")}
                      >
                        <LogOut size={13} />
                        <span className="show-sm">{t("退出登录")}</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-sm"
                        onClick={() => remove(u)}
                        data-tip={t("删除")}
                        aria-label={t("删除账户")}
                      >
                        <Trash2 size={13} />
                        <span className="show-sm">{t("删除")}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Block>

      {creating && (
        <UserModal
          onClose={() => setCreating(false)}
          onSaved={(name) => {
            toast(t("已创建账户 {0}", name));
            reload();
          }}
        />
      )}
      {resetting && (
        <UserModal
          user={resetting}
          onClose={() => setResetting(null)}
          onSaved={(name) => {
            toast(t("已重置 {0} 的密码，其登录已全部退出", name));
            reload();
          }}
        />
      )}
    </>
  );
}

const HOUR = 1;
const DAY = 24;

// the kinds of history the server keeps, in the order they fill the disk
const kinds: {
  key: keyof Retention;
  label: string;
  desc: string;
  tables: string[];
  options: number[];
}[] = [
  {
    key: "raw",
    label: t("原始指标"),
    desc: t("主机每次上报的 CPU、内存、网络等，实时曲线用"),
    tables: ["metrics_raw"],
    options: [6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 3 * DAY, 7 * DAY],
  },
  {
    key: "minute",
    label: t("分钟指标"),
    desc: t("按分钟聚合的主机指标，历史曲线用"),
    tables: ["metrics_1m"],
    options: [7 * DAY, 14 * DAY, 30 * DAY, 60 * DAY, 90 * DAY, 180 * DAY, 365 * DAY],
  },
  {
    key: "results",
    label: t("监控结果"),
    desc: t("可用性检查和插件上报；少于 90 天会缩短状态页的可用率"),
    tables: ["monitor_results", "plugin_reports"],
    options: [30 * DAY, 60 * DAY, 90 * DAY, 180 * DAY, 365 * DAY, 730 * DAY],
  },
  {
    key: "files",
    label: t("文件结果"),
    desc: t("文件监控每次统计的大小和数量"),
    tables: ["file_results"],
    options: [7 * DAY, 14 * DAY, 30 * DAY, 60 * DAY, 90 * DAY, 180 * DAY, 365 * DAY],
  },
  {
    key: "events",
    label: t("事件记录"),
    desc: t("已恢复的告警、已处理的进程记录和已发送的通知"),
    tables: ["alert_events", "process_events", "notifications"],
    options: [30 * DAY, 90 * DAY, 180 * DAY, 365 * DAY, 730 * DAY],
  },
];

function recent(ms: number): string {
  return Date.now() - ms < 60_000 ? t("刚刚") : ago(ms);
}

function span(hours: number): string {
  return hours % DAY === 0 ? t("{0} 天", hours / DAY) : t("{0} 小时", hours);
}

function Database() {
  const db = useApi<DatabaseInfo>("/api/database");
  const confirm = useConfirm();
  const toast = useToast();
  const [draft, setDraft] = useState<Retention | null>(null);
  const [busy, setBusy] = useState<"" | "save" | "prune" | "compact">("");
  const info = db.data;
  useEffect(() => {
    if (info) {
      setDraft(info.retention);
    }
  }, [info]);
  if (!info || !draft) {
    return null;
  }
  const { stats } = info;
  const dirty = kinds.some((k) => draft[k.key] !== info.retention[k.key]);
  const shorter = kinds.filter((k) => draft[k.key] < info.retention[k.key]);

  const run = async (what: "save" | "prune" | "compact", fn: () => Promise<string>) => {
    setBusy(what);
    try {
      toast(await fn());
      await db.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : t("操作失败"), "error");
    } finally {
      setBusy("");
    }
  };

  const save = async () => {
    if (shorter.length > 0) {
      const ok = await confirm({
        title: t("缩短保留时长"),
        message: t("{0}。超出的数据会在下一次清理时删除，删除后不能恢复。", shorter.map((k) => t("{0}改为 {1}", k.label, span(draft[k.key]))).join(t("，"))),
        confirm: t("保存"),
        danger: true,
      });
      if (!ok) {
        return;
      }
    }
    await run("save", async () => {
      await api.put("/api/database/retention", draft);
      return t("保留时长已保存");
    });
  };

  const reset = () =>
    run("save", async () => {
      await api.del("/api/database/retention");
      return t("已恢复为配置文件里的保留时长");
    });

  const prune = async () => {
    const ok = await confirm({
      title: t("立即清理过期数据"),
      message: t("删除超过保留时长的数据，删除后不能恢复。面板每小时也会自动清理一次。"),
      confirm: t("清理"),
      danger: true,
    });
    if (ok) {
      await run("prune", async () => {
        const res = await api.post<{ deleted: number }>("/api/database/prune");
        return res.deleted > 0 ? t("已删除 {0} 行", res.deleted.toLocaleString()) : t("没有过期数据");
      });
    }
  };

  const compact = async () => {
    const ok = await confirm({
      title: t("压缩数据库"),
      message: t("重写数据库文件，把已删除数据占的空间还给磁盘。期间面板和主机上报会等待，数据库越大越久；磁盘需要有约 {0} 的剩余空间。", bytes(stats.size)),
      confirm: t("压缩"),
    });
    if (ok) {
      await run("compact", async () => {
        const res = await api.post<{ before: number; after: number }>("/api/database/compact");
        return t("压缩完成，{0} → {1}", bytes(res.before), bytes(res.after));
      });
    }
  };

  const facts = [
    {
      label: t("数据库大小"),
      value: bytes(stats.size),
      foot: stats.wal_size > 0 ? t("另有 {0} 写入日志", bytes(stats.wal_size)) : t("SQLite 单文件"),
    },
    {
      label: t("可回收空间"),
      value: bytes(stats.free_size),
      foot: stats.free_size > 0 ? t("压缩后还给磁盘") : t("没有可回收的空间"),
    },
    { label: t("上次清理"), value: stats.last_prune ? recent(stats.last_prune) : t("还没有"), foot: t("每小时自动清理一次") },
    { label: t("上次压缩"), value: stats.last_compact ? recent(stats.last_compact) : t("从未"), foot: t("只在手动点击时进行") },
  ];

  return (
    <Block
      title={t("数据库")}
      note={t("历史数据保留多久，以及清理和压缩。")}
      action={
        <div className="sx-db-acts">
          <button type="button" className="btn btn-sm" disabled={busy !== ""} onClick={prune}>
            <Eraser size={13} />
            {busy === "prune" ? t("清理中…") : t("立即清理")}
          </button>
          <button type="button" className="btn btn-sm" disabled={busy !== ""} onClick={compact}>
            <PackageOpen size={13} />
            {busy === "compact" ? t("压缩中…") : t("压缩数据库")}
          </button>
        </div>
      }
    >
      <div className="sx-db">
        <div className="sx-facts sx-db-facts">
          {facts.map((f) => (
            <div key={f.label} className="sx-fact">
              <div className="sx-fact-label">{f.label}</div>
              <div className="sx-fact-value">
                <span className="sx-db-value">{f.value}</span>
              </div>
              <div className="sx-fact-foot">{f.foot}</div>
            </div>
          ))}
        </div>
        <div className="sx-table sx-kinds" role="table">
          <div className="sx-tr sx-th" role="row">
            <span role="columnheader">{t("数据")}</span>
            <span role="columnheader">{t("行数")}</span>
            <span role="columnheader">{t("最早一条")}</span>
            <span role="columnheader">{t("保留时长")}</span>
          </div>
          {kinds.map((k) => {
            const tables = stats.tables.filter((t) => k.tables.includes(t.name));
            const rows = tables.reduce((n, t) => n + t.rows, 0);
            const oldest = Math.min(...tables.filter((t) => t.oldest > 0).map((t) => t.oldest));
            const options = [...new Set([...k.options, draft[k.key], info.retention[k.key]])].sort((a, b) => a - b);
            return (
              <div key={k.key} className="sx-tr" role="row">
                <div className="sx-kind" role="cell">
                  <span className="sx-kind-name">{k.label}</span>
                  <span className="sx-kind-desc">{k.desc}</span>
                </div>
                <div className="sx-cell-used" role="cell" data-label={t("行数")}>
                  {rows.toLocaleString()}
                </div>
                <div className="sx-cell-used" role="cell" data-label={t("最早一条")}>
                  {Number.isFinite(oldest) ? ago(oldest) : <span className="muted">{t("没有数据")}</span>}
                </div>
                <div className="sx-cell-keep" role="cell" data-label={t("保留时长")}>
                  <select
                    className="select select-sm"
                    aria-label={t("{0}保留时长", k.label)}
                    value={draft[k.key]}
                    onChange={(e) => setDraft({ ...draft, [k.key]: Number(e.target.value) })}
                  >
                    {options.map((h) => (
                      <option key={h} value={h}>
                        {span(h)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            );
          })}
          <div className="sx-db-foot">
            <span className="sx-db-hint">
              {info.retention_custom
                ? t("正在使用面板里保存的保留时长，配置文件里的 retention 不生效。")
                : t("正在使用配置文件里的 retention；在这里保存后以面板为准。")}
            </span>
            {info.retention_custom && (
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== ""} onClick={reset}>
                {t("恢复配置文件的值")}
              </button>
            )}
            <button type="button" className="btn btn-primary btn-sm" disabled={!dirty || busy !== ""} onClick={save}>
              {busy === "save" ? t("保存中…") : t("保存")}
            </button>
          </div>
        </div>
      </div>
    </Block>
  );
}

function Roles({ list }: { list: User[] }) {
  const count = (r: Role) => list.filter((u) => u.role === r).length;
  return (
    <Block title={t("权限组")} note={t("两个固定的权限组，调整后立即生效。")}>
      <div className="sx-roles">
        {roles.map((r) => (
          <div key={r} className={`sx-rolecard ${r}`}>
            <div className="sx-rolecard-head">
              <span className="sx-rolecard-icon">{r === "admin" ? <ShieldCheck size={15} /> : <Eye size={15} />}</span>
              <span className="sx-rolecard-name">{roleMeta[r].label}</span>
              <span className="sx-rolecard-count">{t("{0} 人", count(r))}</span>
            </div>
            <ul className="sx-caps">
              {capabilities.map((c) => {
                const grant = r === "admin" ? true : c.viewer;
                return (
                  <li key={c.label} className={grant ? "yes" : "no"}>
                    {grant ? <Check size={13} aria-label={t("可以")} /> : <Minus size={13} aria-label={t("不可以")} />}
                    <span>
                      {c.label}
                      {typeof grant === "string" && <em>{grant}</em>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </Block>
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
      crumb={t("成员")}
      title={user ? t("重置 {0} 的密码", user.username) : t("添加成员")}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("取消")}
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            {user ? t("重置") : t("创建")}
          </button>
        </>
      }
    >
      <div className="set-form">
        {!user && (
          <Field label={t("用户名")} hint={t("2–32 位字母、数字、下划线、点或短横线")}>
            <input className="input" value={username} autoFocus onChange={(e) => setUsername(e.target.value)} />
          </Field>
        )}
        <Field label={user ? t("新密码") : t("密码")} hint={user ? t("至少 8 位，重置后该账户的登录会全部退出") : t("至少 8 位")}>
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
          <FieldBlock label={t("权限组")}>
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
    return <span className="muted">{t("永不过期")}</span>;
  }
  if (k.expires_at < Date.now()) {
    return <span className="sx-bad">{t("已过期")}</span>;
  }
  return dateTime(k.expires_at);
}

function Keys({ list, reload }: { list: ApiKey[]; reload: () => void }) {
  const confirm = useConfirm();
  const toast = useToast();
  const { isAdmin } = useAuth();
  const [creating, setCreating] = useState(false);

  const revoke = async (k: ApiKey) => {
    const ok = await confirm({
      title: t("吊销 {0}", k.name),
      message: t("使用这个 Key 的脚本和集成会立即无法访问 API。"),
      confirm: t("吊销"),
      danger: true,
    });
    if (ok) {
      await api.del(`/api/keys/${k.id}`);
      toast(t("已吊销 {0}", k.name));
      reload();
    }
  };

  return (
    <>
      <Block
        title={isAdmin ? "API Key" : t("我的 API Key")}
        count={list.length}
        note={
          <>
            {tx("请求时带上 {0}，Key 继承创建者的权限组。", <code>Authorization: Bearer &lt;key&gt;</code>)}
          </>
        }
        action={
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
            <Plus size={13} />
            {t("创建 Key")}
          </button>
        }
      >
        {list.length === 0 ? (
          <div className="sx-empty">
            <Empty
              icon={<KeyRound size={16} />}
              title={t("还没有 API Key")}
              hint={t("建议每个用途单独建一个，例如 Grafana、部署脚本，方便单独吊销。")}
            />
          </div>
        ) : (
          <div className={`sx-table sx-keys ${isAdmin ? "" : "own"}`} role="table">
            <div className="sx-tr sx-th" role="row">
              <span role="columnheader">{t("名称")}</span>
              {isAdmin && <span role="columnheader">{t("创建者")}</span>}
              <span role="columnheader">{t("创建时间")}</span>
              <span role="columnheader">{t("最近使用")}</span>
              <span role="columnheader">{t("有效期")}</span>
              <span role="columnheader" />
            </div>
            {list.map((k) => (
              <div key={k.id} className="sx-tr" role="row">
                <div className="sx-key-name" role="cell">
                  <span className="ellipsis">{k.name}</span>
                  <code className="sx-prefix">{k.prefix}…</code>
                </div>
                {isAdmin && (
                  <div className="sx-cell-owner ellipsis" role="cell" data-label={t("创建者")}>
                    {k.username}
                  </div>
                )}
                <div className="sx-cell-created" role="cell" data-label={t("创建时间")}>
                  {dateTime(k.created_at)}
                </div>
                <div className="sx-cell-used" role="cell" data-label={t("最近使用")}>
                  {k.last_used_at ? ago(k.last_used_at) : <span className="muted">{t("从未使用")}</span>}
                </div>
                <div className="sx-cell-expiry" role="cell" data-label={t("有效期")}>
                  {expiry(k)}
                </div>
                <div className="sx-acts" role="cell">
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    onClick={() => revoke(k)}
                    data-tip={t("吊销")}
                    aria-label={t("吊销")}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Block>
      {creating && <KeyModal onClose={() => setCreating(false)} onCreated={reload} />}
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
        title={t("{0} 已创建", created.api_key.name)}
        onClose={onClose}
        footer={
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {t("完成")}
          </button>
        }
      >
        <div className="set-form">
          <div className="set-once">
            <ShieldCheck size={15} />
            {t("这个 Key 只显示这一次，请立即复制并妥善保存。")}
          </div>
          <CopyBox text={created.key} />
          <FieldBlock label={t("示例")}>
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
      title={t("创建 API Key")}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("取消")}
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={!name.trim()}>
            {t("创建")}
          </button>
        </>
      }
    >
      <div className="set-form">
        <Field label={t("名称")} hint={t("用来区分用途，例如 Grafana、部署脚本")}>
          <input className="input" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
        </Field>
        <FieldBlock label={t("有效期")}>
          <Segmented
            value={days}
            onChange={setDays}
            options={[
              { value: "0", label: t("永不过期") },
              { value: "30", label: t("30 天") },
              { value: "90", label: t("90 天") },
              { value: "365", label: t("1 年") },
            ]}
          />
        </FieldBlock>
        {error && <div className="error-text">{error}</div>}
      </div>
    </Modal>
  );
}
