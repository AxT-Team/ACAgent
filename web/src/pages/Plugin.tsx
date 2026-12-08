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
import { Segmented } from "../components/ui/Field";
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
  const { plugins, loading, reload } = usePlugins();
  const { isAdmin } = useAuth();
  const confirm = useConfirm();
  const toast = useToast();
  const navigate = useNavigate();
  const plugin = plugins.find((p) => p.name === name);

  if (!plugin) {
    return loading ? null : <Navigate to="/plugins" replace />;
  }

  const remove = async () => {
    const ok = await confirm({
      title: `卸载 ${plugin.title}`,
      message: plugin.panel_only
        ? "面板会删除这个插件包和它的页面。"
        : "面板会删除插件包和它上报的数据，主机会停止并删除这个插件。主机上的信任记录需要用 acagent plugin untrust 手动清除。",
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

  const targets = plugin.enabled ? plugin.targets : [];
  const running = targets.filter((t) => targetState(t) === "running").length;
  const waiting = targets.filter((t) => t.state === "untrusted").length;
  const latest = targets.reduce((ts, t) => Math.max(ts, t.report?.ts ?? 0), 0);

  return (
    <div className="page pc-page">
      <div className="page-head page-head-row">
        <div className="pc-head">
          <span className="plugin-icon pc-icon">
            <Puzzle size={18} />
          </span>
          <div className="pc-head-text">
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
          {isAdmin && (
            <button
              type="button"
              className="btn btn-icon pc-remove"
              onClick={() => void remove()}
              data-tip="卸载插件"
              aria-label="卸载插件"
            >
              <Trash2 size={14} />
            </button>
          )}
          <Link className="btn" to={pluginPath(plugin)}>
            <AppWindow size={14} />
            插件页面
          </Link>
        </div>
      </div>

      <section className="pc-summary" aria-label="插件概况">
        {!plugin.panel_only && (
          <div className="pc-stats">
            <div className="pc-stat">
              <div className="pc-stat-label">运行方式</div>
              <div className="pc-stat-value text">{plugin.mode === "daemon" ? "常驻进程" : `每 ${plugin.interval_s} 秒`}</div>
              <div className="pc-stat-foot">
                {plugin.mode === "daemon" ? "持续运行，逐行上报" : "定时运行一次并上报"}
              </div>
            </div>
            <div className="pc-stat">
              <div className="pc-stat-label">下发范围</div>
              <div className="pc-stat-value">
                {targets.length}
                <span className="pc-stat-unit">台</span>
              </div>
              <div className="pc-stat-foot">
                {!plugin.enabled ? "还没有下发" : plugin.all_agents ? "全部主机，含以后新增" : "指定的主机"}
              </div>
            </div>
            <div className="pc-stat">
              <div className="pc-stat-label">运行中</div>
              <div className="pc-stat-value" style={running > 0 ? { color: "var(--green)" } : undefined}>
                {running}
                <span className="pc-stat-unit">/ {targets.length}</span>
              </div>
              <div className="pc-stat-foot">{latest ? `最近上报 ${ago(latest)}` : "还没有上报"}</div>
            </div>
            <div className="pc-stat">
              <div className="pc-stat-label">待信任</div>
              <div className="pc-stat-value" style={waiting > 0 ? { color: "var(--amber)" } : undefined}>
                {waiting}
                <span className="pc-stat-unit">台</span>
              </div>
              <div className="pc-stat-foot">{waiting > 0 ? "要在主机本机执行信任命令" : "没有主机在等待"}</div>
            </div>
          </div>
        )}
        <dl className={`pc-meta ${plugin.panel_only ? "bare" : ""}`}>
          <div className="id">
            <dt>ID（sha256）</dt>
            <dd className="mono">{plugin.id}</dd>
          </div>
          <div>
            <dt>名称</dt>
            <dd className="mono">{plugin.name}</dd>
          </div>
          <div>
            <dt>作者（未验证）</dt>
            <dd>{plugin.author || "未填写"}</dd>
          </div>
          {plugin.panel_only && (
            <div>
              <dt>运行方式</dt>
              <dd>只有页面，不在主机上运行</dd>
            </div>
          )}
          <div>
            <dt>大小</dt>
            <dd>{bytes(plugin.size)}</dd>
          </div>
          <div>
            <dt>安装时间</dt>
            <dd>{dateTime(plugin.installed_at)}</dd>
          </div>
          <div className="src">
            <dt>来源</dt>
            <dd className="mono">{plugin.source === "upload" ? "手动上传" : plugin.source}</dd>
          </div>
        </dl>
        <div className="pc-risk">
          <ShieldAlert size={14} />
          <span>
            第三方插件，ACAgent 官方不审核，作者由插件自己填写。
            {!plugin.panel_only && "它在主机上以 Agent 服务的权限运行。"}
            {plugin.has_page && "它的页面可以读取面板里的监控数据并联网。"}
          </span>
        </div>
      </section>

      {!plugin.panel_only && (
        <div className={`pc-grid ${isAdmin ? "" : "solo"}`}>
          {isAdmin && <ManageSection key={plugin.id} plugin={plugin} />}
          <HostsSection plugin={plugin} />
        </div>
      )}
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
  return (
    <section className="pc-panel pc-hosts">
      <header className="pc-panel-head">
        <h2 className="pc-panel-title">
          主机状态
          <span className="pc-panel-count">{targets.length}</span>
        </h2>
        <p className="pc-panel-note">面板只负责把插件包发给主机，运行与否由主机决定。</p>
      </header>
      {targets.length === 0 ? (
        <div className="pc-empty">
          <Empty
            icon={<Puzzle size={16} />}
            title={plugin.enabled ? "还没有选择主机" : "插件还没有下发"}
            hint="选择下发范围并保存后，这里显示每台主机的状态。"
          />
        </div>
      ) : (
        <div className="pc-hostlist">
          {targets.map((t) => {
            const state = targetState(t);
            const error = t.error || (t.report && !t.report.ok ? t.report.error : "");
            return (
              <div key={t.agent_id} className="pc-host">
                <span className={`plugin-dot ${t.online ? "ok" : ""}`} title={t.online ? "在线" : "离线"} />
                <Link to={`/hosts/${t.agent_id}`} className="pc-host-name ellipsis">
                  {t.agent_name}
                </Link>
                <span className={`pc-host-sub ellipsis ${error ? "err" : ""}`} title={error || undefined}>
                  {error || (t.report ? `上报于 ${ago(t.report.ts)}` : t.online ? "还没有上报" : "离线")}
                </span>
                <Badge tone={hostStateTone[state]} dot={state === "running"}>
                  {hostStateLabel[state]}
                </Badge>
              </div>
            );
          })}
        </div>
      )}
      {(waiting > 0 || off) && (
        <div className="pc-trust">
          <div className="pc-trust-title">
            <ShieldAlert size={14} />
            在主机上信任
          </div>
          <ol className="pc-steps">
            {off && (
              <li>
                <p>
                  显示“主机未开启插件”的主机，先在 Agent 配置文件（默认 <code>/etc/acagent/config.yaml</code>
                  ）里加上这两行，然后重启 Agent。
                </p>
                <CopyBox text={pluginsSnippet} />
              </li>
            )}
            <li>
              <p>
                在显示“待信任”的主机上执行。命令会先打印这个插件包的名称、作者、要运行的命令和文件列表，核对后输入
                yes。
              </p>
              <CopyBox text={trustCommand(plugin.id)} prompt />
            </li>
            <li>
              <p>
                信任的是这个 sha256 对应的内容，以主机上命令打印的信息为准。两边的 ID 或内容对不上就不要信任；撤销用{" "}
                <code>acagent plugin untrust</code>。
              </p>
            </li>
          </ol>
        </div>
      )}
    </section>
  );
}

type Scope = "off" | "some" | "all";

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

  const scope: Scope = !enabled ? "off" : all ? "all" : "some";
  const setScope = (s: Scope) => {
    setEnabled(s !== "off");
    setAll(s === "all");
  };
  const scopeHint: Record<Scope, string> = {
    off: "所有主机会停止并删除这个插件。",
    some: "只发给下面选中的主机。",
    all: "发给全部主机，包括以后新增的主机。",
  };

  return (
    <section className="pc-panel pc-manage">
      <header className="pc-panel-head">
        <h2 className="pc-panel-title">下发与配置</h2>
        <p className="pc-panel-note">下发不等于运行：每台主机还要在本机信任。</p>
      </header>
      <div className="pc-field">
        <div className="pc-field-label">下发范围</div>
        <Segmented<Scope>
          options={[
            { value: "off", label: "不下发" },
            { value: "some", label: "指定主机" },
            { value: "all", label: "全部主机" },
          ]}
          value={scope}
          onChange={setScope}
        />
        <div className="pc-field-hint">{scopeHint[scope]}</div>
      </div>
      {scope === "some" && (
        <div className="pc-field">
          <div className="pc-field-label">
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
      <div className="pc-field">
        <div className="pc-field-label">插件配置</div>
        <textarea
          className="textarea mono pc-config"
          rows={6}
          value={config}
          onChange={(e) => setConfig(e.target.value)}
          spellCheck={false}
        />
        <div className="pc-field-hint">
          一个 JSON 对象，原样交给插件（环境变量 <code>ACAGENT_PLUGIN_CONFIG</code> 指向的文件），含义由插件决定。
        </div>
      </div>
      <footer className="pc-save">
        <span>{widens ? "会多出要下发的主机，需要再确认一次风险。" : "保存后立即生效。"}</span>
        <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
          {widens ? "下发…" : "保存"}
        </button>
      </footer>
    </section>
  );
}
