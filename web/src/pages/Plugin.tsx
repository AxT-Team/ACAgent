import { AppWindow, ExternalLink, Puzzle, Settings2, ShieldAlert, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import type { Agent, Plugin, PluginTarget } from "../api/types";
import { pluginPath } from "../components/layout/nav";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { Badge } from "../components/ui/Badge";
import { Card } from "../components/ui/Card";
import { CheckList } from "../components/ui/CheckList";
import { CopyBox } from "../components/ui/CopyBox";
import { Empty } from "../components/ui/Empty";
import { Section } from "../components/ui/Section";
import { Switch } from "../components/ui/Switch";
import { useApi } from "../hooks/useApi";
import { useAuth } from "../hooks/useAuth";
import { usePlugins } from "../hooks/usePlugins";
import { ago, bytes, dateTime } from "../lib/format";
import {
  bridgeRequest,
  hostStateLabel,
  hostStateTone,
  pluginRisk,
  pluginSettingsPath,
  pluginsSnippet,
  targetState,
  trustCommand,
} from "../lib/plugins";
import { useTheme } from "../lib/theme";

function Head({ plugin, children }: { plugin: Plugin; children?: React.ReactNode }) {
  return (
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
        {children}
      </div>
    </div>
  );
}

// PluginPage is the plugin's own page in the sidebar. A plugin that ships
// a page gets the whole content area; one without shows its latest reports.
export function PluginPage() {
  const { name } = useParams();
  const { plugins, loading } = usePlugins();
  const { isAdmin } = useAuth();
  const plugin = plugins.find((p) => p.name === name);

  if (!plugin) {
    return loading ? null : <Navigate to="/plugins" replace />;
  }
  if (plugin.has_page) {
    return <PluginFrame key={plugin.id} plugin={plugin} />;
  }
  return (
    <div className="page">
      <Head plugin={plugin}>
        {isAdmin && (
          <Link className="btn" to={pluginSettingsPath(plugin)}>
            <Settings2 size={14} />
            设置
          </Link>
        )}
      </Head>
      <Reports plugin={plugin} />
    </div>
  );
}

// PluginSettingsPage is reached from the plugin store: where the plugin is
// sent, how its hosts are doing, and uninstalling it.
export function PluginSettingsPage() {
  const { name } = useParams();
  const { plugins, loading } = usePlugins();
  const { isAdmin } = useAuth();
  const plugin = plugins.find((p) => p.name === name);

  if (!plugin) {
    return loading ? null : <Navigate to="/plugins" replace />;
  }

  return (
    <div className="page">
      <div className="page-head page-head-row">
        <div className="ps-head">
          <span className="plugin-icon ps-icon">
            <Puzzle size={18} />
          </span>
          <div style={{ minWidth: 0 }}>
            <h1 className="page-title">
              {plugin.title} <span className="plugin-version">{plugin.version}</span>
            </h1>
            <p className="page-sub">{plugin.description || "这个插件没有描述。"}</p>
          </div>
        </div>
        <div className="page-actions">
          {plugin.homepage && (
            <a
              className="btn btn-icon"
              href={plugin.homepage}
              target="_blank"
              rel="noreferrer noopener"
              data-tip="插件主页"
              aria-label="插件主页"
            >
              <ExternalLink size={14} />
            </a>
          )}
          <Link className="btn" to={pluginPath(plugin)}>
            <AppWindow size={14} />
            插件页面
          </Link>
        </div>
      </div>

      <div className="notice plugin-risk">
        <ShieldAlert size={14} />
        <span className="plugin-risk-text">
          <b>第三方插件，ACAgent 官方不审核</b>
          <span>
            作者“{plugin.author || "未填写"}”由插件自己填写，未经验证。
            {!plugin.panel_only && "它在主机上以 Agent 服务的权限运行。"}
            {plugin.has_page && "它的页面可以读取面板里的监控数据并联网。"}
          </span>
        </span>
      </div>

      <div className="st-layout ps-layout">
        <div className="st-main">
          {plugin.panel_only ? (
            <PackageSection plugin={plugin} />
          ) : (
            <>
              {isAdmin && <ManageSection key={plugin.id} plugin={plugin} />}
              <HostsSection plugin={plugin} />
            </>
          )}
        </div>
        <aside className="st-side">
          {!plugin.panel_only && <PackageSection plugin={plugin} />}
          {isAdmin && <RemoveSection plugin={plugin} />}
        </aside>
      </div>
    </div>
  );
}

function notSent(plugin: Plugin) {
  return (
    <div className="card">
      <Empty
        icon={<Puzzle size={16} />}
        title={plugin.enabled ? "还没有选择主机" : "插件还没有下发"}
        hint="在插件商店里打开这个插件的设置，选择要运行它的主机。"
      />
    </div>
  );
}

function Reports({ plugin }: { plugin: Plugin }) {
  if (!plugin.enabled || plugin.targets.length === 0) {
    return notSent(plugin);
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

// PluginFrame gives the content area to the page a plugin ships. The page
// is third-party code and does what it likes in there, network included,
// but it runs in a sandboxed frame with an opaque origin: it has no session
// and cannot call the API. The console posts the plugin's data to it and
// reads panel data for it, GET only and never credentials (see bridgeRequest).
function PluginFrame({ plugin }: { plugin: Plugin }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const theme = useTheme();
  const [ready, setReady] = useState(0);
  const [mockPage, setMockPage] = useState("");
  const inFlight = useRef(0);
  // the theme at load time rides in the URL so the page paints right at once
  const [initialTheme] = useState(theme);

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
      const msg = e.data as { type?: unknown; id?: unknown; path?: unknown };
      if (msg.type === "acagent:ready") {
        setReady((n) => n + 1);
      }
      if (msg.type === "acagent:api") {
        const reply = (result: object) =>
          frame.current?.contentWindow?.postMessage({ type: "acagent:api:result", id: msg.id, ...result }, "*");
        const allowed = bridgeRequest(plugin.id, msg);
        if (allowed === null) {
          reply({ ok: false, error: "not permitted" });
        } else if (inFlight.current >= 16) {
          reply({ ok: false, error: "too many requests at once" });
        } else {
          inFlight.current++;
          api
            .getForPlugin<unknown>(allowed)
            .then((data) => reply({ ok: true, data }))
            .catch((err: Error) => reply({ ok: false, error: err.message }))
            .finally(() => inFlight.current--);
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [plugin.id]);

  const message = useMemo(() => {
    let config: unknown = {};
    try {
      config = JSON.parse(plugin.config || "{}");
    } catch {
      // keep {}
    }
    return {
      type: "acagent:data",
      theme,
      plugin: { id: plugin.id, name: plugin.name, title: plugin.title, version: plugin.version, config },
      hosts: plugin.targets.map((t) => ({
        agent_id: t.agent_id,
        agent_name: t.agent_name,
        online: t.online,
        state: targetState(t),
        report: t.report && { ts: t.report.ts, ok: t.report.ok, data: t.report.data, error: t.report.error },
      })),
    };
  }, [plugin, theme]);

  useEffect(() => {
    if (ready > 0) {
      // the frame has an opaque origin, so there is no origin to name
      frame.current?.contentWindow?.postMessage(message, "*");
    }
  }, [message, ready]);

  if (mock ? !mockPage : !plugin.page_url) {
    return null;
  }
  return (
    <iframe
      ref={frame}
      className="plugin-frame"
      title={plugin.title}
      sandbox="allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads"
      referrerPolicy="no-referrer"
      {...(mock ? { srcDoc: mockPage } : { src: `${plugin.page_url}#acagent-theme=${initialTheme}` })}
    />
  );
}

function HostsSection({ plugin }: { plugin: Plugin }) {
  const targets = plugin.enabled ? plugin.targets : [];
  const waiting = targets.filter((t) => t.state === "untrusted").length;
  const off = targets.some((t) => targetState(t) === "disabled");
  const running = targets.filter((t) => targetState(t) === "running").length;
  return (
    <>
      {(waiting > 0 || off) && (
        <Section
          title="在主机上信任"
          className="ps-trust"
          note="面板只能把插件包发给主机，不能让它运行。每台主机都要由管理员在本机确认一次。"
        >
          <ol className="ps-steps">
            {off && (
              <li>
                <div className="ps-step-text">
                  显示“主机未开启插件”的主机，先在 Agent 配置文件（默认 <code>/etc/acagent/config.yaml</code>
                  ）里加上这两行，然后重启 Agent。
                </div>
                <CopyBox text={pluginsSnippet} />
              </li>
            )}
            <li>
              <div className="ps-step-text">
                在显示“待信任”的主机上执行。命令会先打印这个插件包的名称、作者、要运行的命令和文件列表，核对后输入 yes。
              </div>
              <CopyBox text={trustCommand(plugin.id)} prompt />
            </li>
            <li>
              <div className="ps-step-text">
                信任的是这个 sha256 对应的内容，以主机上命令打印的信息为准。两边的 ID 或内容对不上就不要信任；撤销用{" "}
                <code>acagent plugin untrust</code>。
              </div>
            </li>
          </ol>
        </Section>
      )}
      <Section
        title="主机"
        count={targets.length}
        className="ps-hosts"
        aside={
          targets.length > 0 && (
            <span className="ps-tally">
              {running} 台运行中{waiting > 0 && <span className="plugin-waiting">，{waiting} 台待信任</span>}
            </span>
          )
        }
      >
        {targets.length === 0 ? (
          <Empty
            icon={<Puzzle size={16} />}
            title={plugin.enabled ? "还没有选择主机" : "插件还没有下发"}
            hint="打开“下发到主机”并选择主机后，这里显示每台主机的状态。"
          />
        ) : (
          targets.map((t) => {
            const state = targetState(t);
            const error = t.error || (t.report && !t.report.ok ? t.report.error : "");
            return (
              <div key={t.agent_id} className="st-item ps-host">
                <span className={`plugin-dot ${t.online ? "ok" : ""}`} title={t.online ? "在线" : "离线"} />
                <div className="st-item-main">
                  <div className="st-item-title">
                    <Link to={`/hosts/${t.agent_id}`} className="ellipsis">
                      {t.agent_name}
                    </Link>
                  </div>
                  <div className={`st-item-sub ${error ? "ps-host-error" : ""}`} title={error || undefined}>
                    {error || (t.report ? `上报于 ${ago(t.report.ts)}` : t.online ? "还没有上报" : "离线")}
                  </div>
                </div>
                <Badge tone={hostStateTone[state]} dot={state === "running"}>
                  {hostStateLabel[state]}
                </Badge>
              </div>
            );
          })
        )}
      </Section>
    </>
  );
}

function PackageSection({ plugin }: { plugin: Plugin }) {
  return (
    <Section title="插件包" className="ps-package">
      <dl className="kv ps-kv">
        <dt>ID</dt>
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
    </Section>
  );
}

function ManageSection({ plugin }: { plugin: Plugin }) {
  const { reload } = usePlugins();
  const { data: agents } = useApi<Agent[]>("/api/agents");
  const confirm = useConfirm();
  const toast = useToast();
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

  return (
    <>
      {!plugin.panel_only && (
        <Section
          title="下发"
          className="ps-send"
          note="选择哪些主机运行这个插件。下发不等于运行：每台主机还要在本机信任。"
        >
          <div className="st-row ps-first">
            <Switch
              checked={enabled}
              onChange={setEnabled}
              label="下发到主机"
              hint="关闭后，所有主机会停止并删除这个插件。"
            />
          </div>
          {enabled && (
            <div className="st-row">
              <Switch checked={all} onChange={setAll} label="全部主机" hint="包括以后新增的主机。" />
            </div>
          )}
          {enabled && !all && (
            <div className="st-row st-row-stack">
              <div className="st-row-label">
                主机 <span className="muted">已选 {selected.length} 台</span>
              </div>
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
            </div>
          )}
          <div className="st-row st-row-stack">
            <div className="st-row-text">
              <div className="st-row-label">插件配置</div>
              <div className="st-row-hint">
                一个 JSON 对象，原样交给插件（环境变量 <code>ACAGENT_PLUGIN_CONFIG</code> 指向的文件），含义由插件决定。
              </div>
            </div>
            <textarea
              className="textarea mono"
              rows={5}
              value={config}
              onChange={(e) => setConfig(e.target.value)}
              spellCheck={false}
            />
          </div>
          <div className="st-row ps-save">
            <span className="st-row-hint">
              {widens ? "会多出要下发的主机，需要再确认一次风险。" : "保存后立即生效。"}
            </span>
            <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
              {widens ? "下发…" : "保存"}
            </button>
          </div>
        </Section>
      )}
    </>
  );
}

function RemoveSection({ plugin }: { plugin: Plugin }) {
  const { reload } = usePlugins();
  const confirm = useConfirm();
  const toast = useToast();
  const navigate = useNavigate();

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
    <Section title="卸载" className="ps-remove">
      <div className="st-row ps-first">
        <div className="st-row-text">
          <div className="st-row-label">卸载插件</div>
          <div className="st-row-hint">
            {plugin.panel_only ? "从面板移除这个插件。" : "从面板和所有主机上移除，上报的数据一并删除。"}
          </div>
        </div>
        <button type="button" className="btn btn-danger btn-sm" onClick={() => void remove()}>
          <Trash2 size={13} />
          卸载
        </button>
      </div>
    </Section>
  );
}
