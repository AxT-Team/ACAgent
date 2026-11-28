import { Database, ExternalLink, LockKeyhole, Puzzle, ShieldAlert, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import type { Agent, Plugin, PluginTarget } from "../api/types";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { Badge } from "../components/ui/Badge";
import { Card } from "../components/ui/Card";
import { CheckList } from "../components/ui/CheckList";
import { CopyBox } from "../components/ui/CopyBox";
import { Empty } from "../components/ui/Empty";
import { Field, FieldBlock, Segmented } from "../components/ui/Field";
import { Switch } from "../components/ui/Switch";
import { useApi } from "../hooks/useApi";
import { useAuth } from "../hooks/useAuth";
import { usePlugins } from "../hooks/usePlugins";
import { ago, bytes, dateTime } from "../lib/format";
import {
  bridgePath,
  hostStateLabel,
  hostStateTone,
  permissionLabel,
  pluginRisk,
  pluginsSnippet,
  targetState,
  trustCommand,
} from "../lib/plugins";
import { useTheme } from "../lib/theme";

type Tab = "data" | "hosts" | "settings";

export function PluginPage() {
  const { name } = useParams();
  const { plugins, loading } = usePlugins();
  const { isAdmin } = useAuth();
  const plugin = plugins.find((p) => p.name === name);
  const [tab, setTab] = useState<Tab>("data");

  if (!plugin) {
    return loading ? null : <Navigate to="/plugins" replace />;
  }
  const waiting = plugin.targets.filter((t) => t.state === "untrusted").length;
  const needsGrant = plugin.permissions.length > 0 && !plugin.granted;
  const shown: Tab =
    plugin.panel_only && tab === "hosts" ? "data" : plugin.panel_only || plugin.enabled || !isAdmin ? tab : "settings";

  return (
    <div className="page">
      <div className="page-head">
        <div style={{ minWidth: 0 }}>
          <h1 className="page-title">
            {plugin.title} <span className="muted mono plugin-version">{plugin.version}</span>
          </h1>
          <p className="page-sub">{plugin.description || "这个插件没有描述。"}</p>
        </div>
        <div className="page-actions">
          {plugin.homepage && (
            <a className="btn" href={plugin.homepage} target="_blank" rel="noreferrer noopener">
              <ExternalLink size={14} />
              主页
            </a>
          )}
        </div>
      </div>

      <div className="notice plugin-risk">
        <ShieldAlert size={14} />
        <span>
          第三方插件，作者“{plugin.author || "未填写"}”（插件自己填写，未经验证）。ACAgent 官方不审核插件，
          {plugin.panel_only
            ? "这个插件只有页面，不在主机上运行；下面显示的页面来自插件。"
            : "它在主机上以 Agent 服务的权限运行，下面显示的数据和页面都来自插件。"}
        </span>
      </div>

      <div className="toolbar">
        <Segmented
          value={shown}
          onChange={setTab}
          options={[
            { value: "data", label: "数据" },
            ...(plugin.panel_only
              ? []
              : [{ value: "hosts" as const, label: "主机", count: plugin.enabled ? plugin.targets.length : 0 }]),
            ...(isAdmin ? [{ value: "settings" as const, label: plugin.panel_only ? "设置" : "下发与设置" }] : []),
          ]}
        />
        {plugin.enabled && waiting > 0 && shown !== "hosts" && (
          <button type="button" className="btn btn-sm" onClick={() => setTab("hosts")}>
            <LockKeyhole size={13} />
            {waiting} 台主机待信任
          </button>
        )}
      </div>

      {shown === "data" && needsGrant && (
        <div className="notice" style={{ marginBottom: 12 }}>
          <Database size={14} />
          <span>
            这个插件的页面想读取面板数据，但还没有被允许，页面可能显示不完整。
            {isAdmin ? "在“设置”里查看它要读取的内容并决定是否允许。" : "需要管理员在插件设置里允许。"}
          </span>
        </div>
      )}
      {shown === "data" && <DataTab plugin={plugin} />}
      {shown === "hosts" && <HostsTab plugin={plugin} />}
      {shown === "settings" && <SettingsTab key={plugin.id} plugin={plugin} />}
    </div>
  );
}

function notSent(plugin: Plugin) {
  return (
    <div className="card">
      <Empty
        icon={<Puzzle size={16} />}
        title={plugin.enabled ? "还没有选择主机" : "插件还没有下发"}
        hint="在“下发与设置”里选择要运行这个插件的主机。"
      />
    </div>
  );
}

function DataTab({ plugin }: { plugin: Plugin }) {
  if (plugin.panel_only) {
    return <PluginFrame plugin={plugin} />;
  }
  if (!plugin.enabled || plugin.targets.length === 0) {
    return notSent(plugin);
  }
  if (plugin.has_page) {
    return <PluginFrame plugin={plugin} />;
  }
  return (
    <div className="plugin-reports">
      {plugin.targets.map((t) => (
        <Card
          key={t.agent_id}
          title={<Link to={`/hosts/${t.agent_id}`}>{t.agent_name}</Link>}
          sub={t.report ? `${ago(t.report.ts)} · ${t.report.duration_ms} ms` : undefined}
          actions={<StateBadge target={t} />}
        >
          <ReportBody target={t} />
        </Card>
      ))}
    </div>
  );
}

function StateBadge({ target }: { target: PluginTarget }) {
  const state = targetState(target);
  return (
    <Badge tone={hostStateTone[state]} dot={state === "running"}>
      {hostStateLabel[state]}
    </Badge>
  );
}

// ReportBody shows the latest JSON document of a plugin without a page of
// its own: top-level scalars as a table, anything nested as JSON.
function ReportBody({ target }: { target: PluginTarget }) {
  const r = target.report;
  if (!r) {
    return <div className="muted small">{target.state === "running" ? "等待第一次上报…" : "还没有数据"}</div>;
  }
  if (!r.ok) {
    return <div className="plugin-error mono">{r.error || "插件运行失败"}</div>;
  }
  const data = r.data;
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return <pre className="plugin-json">{JSON.stringify(data, null, 2)}</pre>;
  }
  const entries = Object.entries(data as Record<string, unknown>);
  const flat = entries.filter(([, v]) => v === null || typeof v !== "object");
  const nested = entries.filter(([, v]) => v !== null && typeof v === "object");
  return (
    <>
      {flat.length > 0 && (
        <dl className="kv">
          {flat.map(([k, v]) => (
            <FlatRow key={k} name={k} value={v} />
          ))}
        </dl>
      )}
      {nested.map(([k, v]) => (
        <div key={k} className="plugin-nested">
          <div className="small muted mono">{k}</div>
          <pre className="plugin-json">{JSON.stringify(v, null, 2)}</pre>
        </div>
      ))}
    </>
  );
}

function FlatRow({ name, value }: { name: string; value: unknown }) {
  return (
    <>
      <dt className="mono">{name}</dt>
      <dd className="mono">{String(value)}</dd>
    </>
  );
}

const mock = import.meta.env.DEV && import.meta.env.VITE_MOCK === "1";

// PluginFrame shows the page a plugin ships. The page is third-party code:
// it runs in a sandboxed frame with an opaque origin and (by the CSP the
// server sends with it) no network access, so it has no session and cannot
// call the API. The console posts the plugin's data to it instead, and reads
// panel data for it: only GET requests covered by the permissions the
// plugin declares, and only once an administrator granted them.
function PluginFrame({ plugin }: { plugin: Plugin }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const theme = useTheme();
  const [ready, setReady] = useState(0);
  const [height, setHeight] = useState(320);
  const [mockPage, setMockPage] = useState("");
  const granted = useMemo(() => (plugin.granted ? plugin.permissions : []), [plugin.granted, plugin.permissions]);
  const permissions = useRef(granted);
  const inFlight = useRef(0);
  useEffect(() => {
    permissions.current = granted;
  }, [granted]);

  useEffect(() => {
    if (mock) {
      void import("../mock").then((m) => setMockPage(m.mockPluginPages[plugin.name] ?? ""));
    }
  }, [plugin.name]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || typeof e.data !== "object" || e.data === null) {
        return;
      }
      const msg = e.data as { type?: unknown; height?: unknown };
      if (msg.type === "acagent:ready") {
        setReady((n) => n + 1);
      }
      if (msg.type === "acagent:height" && typeof msg.height === "number" && Number.isFinite(msg.height)) {
        setHeight(Math.min(Math.max(msg.height, 120), 4000));
      }
      if (msg.type === "acagent:api") {
        const { id, path } = e.data as { id?: unknown; path?: unknown };
        const reply = (result: object) =>
          frame.current?.contentWindow?.postMessage({ type: "acagent:api:result", id, ...result }, "*");
        const allowed = bridgePath(permissions.current, path);
        if (allowed === null) {
          reply({ ok: false, error: "not permitted" });
        } else if (inFlight.current >= 8) {
          reply({ ok: false, error: "too many requests at once" });
        } else {
          inFlight.current++;
          api
            .get<unknown>(allowed)
            .then((data) => reply({ ok: true, data }))
            .catch((err: Error) => reply({ ok: false, error: err.message }))
            .finally(() => inFlight.current--);
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const message = useMemo(
    () => ({
      type: "acagent:data",
      theme,
      plugin: { id: plugin.id, name: plugin.name, title: plugin.title, version: plugin.version },
      permissions: granted,
      hosts: plugin.targets.map((t) => ({
        agent_id: t.agent_id,
        agent_name: t.agent_name,
        online: t.online,
        state: targetState(t),
        report: t.report && { ts: t.report.ts, ok: t.report.ok, data: t.report.data, error: t.report.error },
      })),
    }),
    [plugin, theme],
  );

  useEffect(() => {
    if (ready > 0) {
      // the frame has an opaque origin, so there is no origin to name
      frame.current?.contentWindow?.postMessage(message, "*");
    }
  }, [message, ready]);

  if (mock && !mockPage) {
    return null;
  }
  return (
    <div className="card plugin-frame">
      <iframe
        ref={frame}
        title={plugin.title}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        style={{ height }}
        {...(mock ? { srcDoc: mockPage } : { src: `/api/plugins/${plugin.id}/page` })}
      />
    </div>
  );
}

function HostsTab({ plugin }: { plugin: Plugin }) {
  if (!plugin.enabled || plugin.targets.length === 0) {
    return notSent(plugin);
  }
  const waiting = plugin.targets.some((t) => t.state === "untrusted");
  const off = plugin.targets.some((t) => targetState(t) === "disabled");
  return (
    <div className="stack">
      {(waiting || off) && (
        <Card
          title="在主机上信任这个插件"
          sub="面板只能把插件包发给主机，不能让它运行。每台主机都要由管理员在本机确认一次。"
        >
          <div className="stack">
            {off && (
              <div className="deep-notice">
                <div className="small text-2">
                  1. 显示“主机未开启插件”的主机，先在 Agent 配置文件（默认
                  /etc/acagent/config.yaml）里加上下面两行并重启 Agent：
                </div>
                <CopyBox text={pluginsSnippet} />
              </div>
            )}
            <div className="deep-notice">
              <div className="small text-2">
                {off ? "2. " : ""}
                在显示“待信任”的主机上执行。命令会先打印主机上这个插件包的名称、作者、要运行的命令和文件列表，核对后输入
                yes：
              </div>
              <CopyBox text={trustCommand(plugin.id)} prompt />
            </div>
            <div className="notice plugin-risk">
              <ShieldAlert size={14} />
              <span>
                信任的是这个 sha256 对应的内容。请以主机上命令打印的信息为准，而不是面板上的显示；如果两边的 ID
                或内容对不上，不要信任。撤销用 <span className="mono">acagent plugin untrust</span>。
              </span>
            </div>
          </div>
        </Card>
      )}
      <div className="list-card">
        {plugin.targets.map((t) => {
          const state = targetState(t);
          return (
            <div key={t.agent_id} className="lrow plugin-host-row">
              <div style={{ minWidth: 0 }}>
                <div className="lrow-title">
                  <Link to={`/hosts/${t.agent_id}`} className="ellipsis">
                    {t.agent_name}
                  </Link>
                </div>
                <div className="lrow-sub">{t.online ? "在线" : "离线"}</div>
              </div>
              <div>
                <Badge tone={hostStateTone[state]} dot={state === "running"}>
                  {hostStateLabel[state]}
                </Badge>
              </div>
              <div className="small text-2 ellipsis" title={t.error || t.report?.error}>
                {t.error || (t.report && !t.report.ok ? t.report.error : "") || "—"}
              </div>
              <div className="small muted hide-sm">{t.report ? `上报于 ${ago(t.report.ts)}` : "没有上报"}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function SettingsTab({ plugin }: { plugin: Plugin }) {
  const { reload } = usePlugins();
  const { data: agents } = useApi<Agent[]>("/api/agents");
  const confirm = useConfirm();
  const toast = useToast();
  const navigate = useNavigate();
  const [enabled, setEnabled] = useState(plugin.enabled);
  const [all, setAll] = useState(plugin.all_agents);
  const [selected, setSelected] = useState(plugin.agents);
  const [config, setConfig] = useState(plugin.config || "{}");
  const [saving, setSaving] = useState(false);

  const hosts = agents ?? [];
  const before = new Set(plugin.enabled ? plugin.targets.map((t) => t.agent_id) : []);
  const after = !enabled ? [] : all ? hosts.map((a) => a.id) : selected;
  const added = after.filter((id) => !before.has(id));
  const widens = added.length > 0 || (enabled && all && !(plugin.enabled && plugin.all_agents));

  const save = async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(config.trim() || "{}");
    } catch {
      parsed = null;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      toast("插件配置必须是一个 JSON 对象", "error");
      return;
    }
    if (widens) {
      const names = added.map((id) => hosts.find((a) => a.id === id)?.name ?? id);
      const first = await confirm({
        title: `把 ${plugin.title} 下发到主机`,
        message: (
          <>
            {pluginRisk}
            <br />
            <br />
            将下发到：{all ? "全部主机（包括以后新增的主机）" : names.join("、")}。
          </>
        ),
        confirm: "我了解风险，继续",
        danger: true,
      });
      if (!first) {
        return;
      }
      const second = await confirm({
        title: "再次确认",
        message:
          "下发后，这些主机会下载插件包并等待信任。只有主机管理员在本机执行信任命令后插件才会运行；一旦运行，它造成的任何后果由你自己承担。确定要下发吗？",
        confirm: "下发",
        danger: true,
      });
      if (!second) {
        return;
      }
    }
    setSaving(true);
    try {
      await api.put(`/api/plugins/${plugin.id}`, {
        enabled: enabled && !plugin.panel_only,
        all_agents: all,
        agents: selected,
        config: parsed,
        accept_risk: widens,
      });
      await reload();
      toast(widens ? "已下发，等待主机信任" : "已保存");
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setSaving(false);
    }
  };

  const setGranted = async (granted: boolean) => {
    if (granted) {
      const ok = await confirm({
        title: `允许 ${plugin.title} 读取面板数据`,
        message: (
          <>
            插件的页面是第三方代码。允许后，任何打开这个页面的用户都会以自己的身份替它读取下面这些数据（只读）：
            <br />
            <br />
            {plugin.permissions.map((p) => permissionLabel[p] ?? p).join("；")}。
            <br />
            <br />
            页面不能联网，也读不到通知渠道凭据、API Key、用户和设置。ACAgent 官方不审核插件，后果由你自己承担。
          </>
        ),
        confirm: "我了解风险，允许",
        danger: true,
      });
      if (!ok) {
        return;
      }
    }
    try {
      await api.put(`/api/plugins/${plugin.id}`, { granted, accept_risk: granted });
      await reload();
      toast(granted ? "已允许读取面板数据" : "已撤销");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: `卸载 ${plugin.title}`,
      message:
        "面板会删除插件包和它上报的数据，主机会停止并删除这个插件。主机上的信任记录需要用 acagent plugin untrust 手动清除。",
      confirm: "卸载",
      danger: true,
    });
    if (!ok) {
      return;
    }
    await api.del(`/api/plugins/${plugin.id}`);
    await reload();
    toast(`已卸载 ${plugin.title}`);
    navigate("/plugins");
  };

  return (
    <div className="stack">
      {plugin.permissions.length > 0 && (
        <Card
          title="读取面板数据"
          sub="插件声明它的页面要读取这些数据。只读，通过面板转交；更新插件后需要重新允许。"
          actions={<Badge tone={plugin.granted ? "green" : "amber"}>{plugin.granted ? "已允许" : "未允许"}</Badge>}
        >
          <div className="stack">
            <ul className="plugin-perms">
              {plugin.permissions.map((p) => (
                <li key={p}>
                  <span className="mono">{p}</span>
                  <span className="text-2">{permissionLabel[p] ?? p}</span>
                </li>
              ))}
            </ul>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button
                type="button"
                className={plugin.granted ? "btn" : "btn btn-primary"}
                onClick={() => void setGranted(!plugin.granted)}
              >
                {plugin.granted ? "撤销" : "允许…"}
              </button>
            </div>
          </div>
        </Card>
      )}

      {!plugin.panel_only && (
        <Card title="下发" sub="选择哪些主机运行这个插件。下发不等于运行：每台主机还要在本机信任。">
          <div className="stack">
            <Switch
              checked={enabled}
              onChange={setEnabled}
              label="下发到主机"
              hint="关闭后，所有主机会停止并删除这个插件。"
            />
            {enabled && (
              <>
                <Switch checked={all} onChange={setAll} label="全部主机" hint="包括以后新增的主机。" />
                {!all && (
                  <FieldBlock label="主机" full>
                    <CheckList
                      items={hosts.map((a) => ({
                        id: a.id,
                        label: a.name,
                        meta: a.host_info.features?.plugins ? undefined : "未开启插件",
                      }))}
                      value={selected}
                      onChange={setSelected}
                      empty="还没有主机"
                    />
                  </FieldBlock>
                )}
              </>
            )}
            <Field
              label="插件配置"
              hint="一个 JSON 对象，原样交给插件（环境变量 ACAGENT_PLUGIN_CONFIG 指向的文件）。含义由插件决定。"
              full
            >
              <textarea
                className="textarea mono"
                rows={5}
                value={config}
                onChange={(e) => setConfig(e.target.value)}
                spellCheck={false}
              />
            </Field>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
                {widens ? "下发…" : "保存"}
              </button>
            </div>
          </div>
        </Card>
      )}

      <Card title="插件包">
        <dl className="kv">
          <dt>ID (sha256)</dt>
          <dd className="mono plugin-sha">{plugin.id}</dd>
          <dt>名称</dt>
          <dd className="mono">{plugin.name}</dd>
          <dt>作者</dt>
          <dd>{plugin.author || "未填写"}（未验证）</dd>
          <dt>运行方式</dt>
          <dd>
            {plugin.panel_only
              ? "只有页面，不在主机上运行"
              : plugin.mode === "daemon"
                ? "常驻进程"
                : `每 ${plugin.interval_s} 秒运行一次`}
          </dd>
          <dt>大小</dt>
          <dd>{bytes(plugin.size)}</dd>
          <dt>来源</dt>
          <dd className="mono plugin-sha">{plugin.source === "upload" ? "手动上传" : plugin.source}</dd>
          <dt>安装时间</dt>
          <dd>{dateTime(plugin.installed_at)}</dd>
        </dl>
      </Card>

      <Card title="卸载" sub={plugin.panel_only ? "从面板移除这个插件。" : "从面板和所有主机上移除这个插件。"}>
        <button type="button" className="btn btn-danger" onClick={() => void remove()}>
          <Trash2 size={14} />
          卸载插件
        </button>
      </Card>
    </div>
  );
}
