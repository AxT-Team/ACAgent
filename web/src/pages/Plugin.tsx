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
  missingRequired,
  parseConfig,
  pluginRisk,
  pluginSettingsPath,
  pluginsSnippet,
  stripSecrets,
  targetState,
  trustCommand,
  trustOfficialCommand,
  withDefaults,
} from "../lib/plugins";
import { PluginConfigForm } from "../components/PluginConfigForm";
import { PluginIcon } from "../components/ui/PluginIcon";
import { useTheme } from "../lib/theme";
import { t } from "../i18n";
import { tx } from "../i18n/tx";

function Head({ plugin, children }: { plugin: Plugin; children?: React.ReactNode }) {
  return (
    <div className="page-head">
      <div style={{ minWidth: 0 }}>
        <h1 className="page-title">
          {plugin.title} <span className="muted mono plugin-version">{plugin.version}</span>
        </h1>
        <p className="page-sub">{plugin.description || t("这个插件没有描述。")}</p>
      </div>
      <div className="page-actions">
        {plugin.homepage && (
          <a className="btn" href={plugin.homepage} target="_blank" rel="noreferrer noopener">
            <ExternalLink size={14} />
            {t("主页")}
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
            {t("设置")}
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
      title: t("卸载 {0}", plugin.title),
      message: plugin.panel_only
        ? t("面板会删除这个插件包和它的页面。")
        : t(
            "面板会删除插件包和它上报的数据，主机会停止并删除这个插件。主机上的信任记录需要用 acagent plugin untrust 手动清除。",
          ),
      confirm: t("卸载"),
      danger: true,
    });
    if (!ok) {
      return;
    }
    await api.del(`/api/plugins/${plugin.id}`);
    await reload();
    toast(t("已卸载 {0}", plugin.title));
    navigate("/plugins");
  };

  const targets = plugin.enabled ? plugin.targets : [];
  const running = targets.filter((tg) => targetState(tg) === "running").length;
  const waiting = targets.filter((tg) => tg.state === "untrusted").length;
  const latest = targets.reduce((ts, tg) => Math.max(ts, tg.report?.ts ?? 0), 0);

  return (
    <div className="page pc-page">
      <div className="page-head page-head-row">
        <div className="pc-head">
          <span className="plugin-icon pc-icon">
            <PluginIcon name={plugin.icon} size={18} />
          </span>
          <div className="pc-head-text">
            <h1 className="page-title">
              {plugin.title} <span className="plugin-version">{plugin.version}</span>
            </h1>
            <p className="page-sub">{plugin.description || t("这个插件没有描述。")}</p>
          </div>
        </div>
        <div className="page-actions">
          {plugin.homepage && (
            <a
              className="btn btn-icon"
              href={plugin.homepage}
              target="_blank"
              rel="noreferrer noopener"
              data-tip={t("插件主页")}
              aria-label={t("插件主页")}
            >
              <ExternalLink size={14} />
            </a>
          )}
          {isAdmin && (
            <button
              type="button"
              className="btn btn-icon pc-remove"
              onClick={() => void remove()}
              data-tip={t("卸载插件")}
              aria-label={t("卸载插件")}
            >
              <Trash2 size={14} />
            </button>
          )}
          <Link className="btn" to={pluginPath(plugin)}>
            <AppWindow size={14} />
            {t("插件页面")}
          </Link>
        </div>
      </div>

      <section className="pc-summary" aria-label={t("插件概况")}>
        {!plugin.panel_only && (
          <div className="pc-stats">
            <div className="pc-stat">
              <div className="pc-stat-label">{t("运行方式")}</div>
              <div className="pc-stat-value text">
                {plugin.mode === "daemon" ? t("常驻进程") : t("每 {0} 秒", plugin.interval_s)}
              </div>
              <div className="pc-stat-foot">
                {plugin.mode === "daemon" ? t("持续运行，逐行上报") : t("定时运行一次并上报")}
              </div>
            </div>
            <div className="pc-stat">
              <div className="pc-stat-label">{t("下发范围")}</div>
              <div className="pc-stat-value">
                {targets.length}
                <span className="pc-stat-unit">{t("台")}</span>
              </div>
              <div className="pc-stat-foot">
                {!plugin.enabled ? t("还没有下发") : plugin.all_agents ? t("全部主机，含以后新增") : t("指定的主机")}
              </div>
            </div>
            <div className="pc-stat">
              <div className="pc-stat-label">{t("运行中")}</div>
              <div className="pc-stat-value" style={running > 0 ? { color: "var(--green)" } : undefined}>
                {running}
                <span className="pc-stat-unit">/ {targets.length}</span>
              </div>
              <div className="pc-stat-foot">{latest ? t("最近上报 {0}", ago(latest)) : t("还没有上报")}</div>
            </div>
            <div className="pc-stat">
              <div className="pc-stat-label">{t("待信任")}</div>
              <div className="pc-stat-value" style={waiting > 0 ? { color: "var(--amber)" } : undefined}>
                {waiting}
                <span className="pc-stat-unit">{t("台")}</span>
              </div>
              <div className="pc-stat-foot">{waiting > 0 ? t("要在主机本机执行信任命令") : t("没有主机在等待")}</div>
            </div>
          </div>
        )}
        <dl className={`pc-meta ${plugin.panel_only ? "bare" : ""}`}>
          <div className="id">
            <dt>{t("ID（sha256）")}</dt>
            <dd className="mono">{plugin.id}</dd>
          </div>
          <div>
            <dt>{t("名称")}</dt>
            <dd className="mono">{plugin.name}</dd>
          </div>
          <div>
            <dt>{t("作者（未验证）")}</dt>
            <dd>{plugin.author || t("未填写")}</dd>
          </div>
          {plugin.panel_only && (
            <div>
              <dt>{t("运行方式")}</dt>
              <dd>{t("只有页面，不在主机上运行")}</dd>
            </div>
          )}
          <div>
            <dt>{t("大小")}</dt>
            <dd>{bytes(plugin.size)}</dd>
          </div>
          <div>
            <dt>{t("安装时间")}</dt>
            <dd>{dateTime(plugin.installed_at)}</dd>
          </div>
          <div className="src">
            <dt>{t("来源")}</dt>
            <dd className="mono">{plugin.source === "upload" ? t("手动上传") : plugin.source}</dd>
          </div>
        </dl>
        <div className="pc-risk">
          <ShieldAlert size={14} />
          <span>
            {plugin.official
              ? t(
                  "AxT-Team 发布的官方插件。{0}{1}",
                  !plugin.panel_only ? t("它在主机上以 Agent 服务的权限运行。") : "",
                  plugin.has_page ? t("它的页面可以读取面板里的监控数据并联网。") : "",
                )
              : t(
                  "第三方插件，ACAgent 官方不审核，作者由插件自己填写。{0}{1}",
                  !plugin.panel_only ? t("它在主机上以 Agent 服务的权限运行。") : "",
                  plugin.has_page ? t("它的页面可以读取面板里的监控数据并联网。") : "",
                )}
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
        title={plugin.enabled ? t("还没有选择主机") : t("插件还没有下发")}
        hint={t("在插件商店里打开这个插件的设置，选择要运行它的主机。")}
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
      {plugin.targets.map((tg) => (
        <Card
          key={tg.agent_id}
          title={<Link to={`/hosts/${tg.agent_id}`}>{tg.agent_name}</Link>}
          sub={tg.report ? `${ago(tg.report.ts)} · ${tg.report.duration_ms} ms` : undefined}
          actions={<StateBadge target={tg} />}
        >
          <ReportBody target={tg} />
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
    return <div className="muted small">{target.state === "running" ? t("等待第一次上报…") : t("还没有数据")}</div>;
  }
  if (!r.ok) {
    return <div className="plugin-error mono">{r.error || t("插件运行失败")}</div>;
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
    // secrets never reach the page; the server only sent masks anyway
    const config = stripSecrets(plugin.config_schema?.fields ?? [], parseConfig(plugin.config));
    return {
      type: "acagent:data",
      theme,
      plugin: { id: plugin.id, name: plugin.name, title: plugin.title, version: plugin.version, config },
      hosts: plugin.targets.map((tg) => ({
        agent_id: tg.agent_id,
        agent_name: tg.agent_name,
        online: tg.online,
        state: targetState(tg),
        report: tg.report && { ts: tg.report.ts, ok: tg.report.ok, data: tg.report.data, error: tg.report.error },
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
  const waiting = targets.filter((tg) => tg.state === "untrusted").length;
  const off = targets.some((tg) => targetState(tg) === "disabled");
  return (
    <section className="pc-panel pc-hosts">
      <header className="pc-panel-head">
        <h2 className="pc-panel-title">
          {t("主机状态")}
          <span className="pc-panel-count">{targets.length}</span>
        </h2>
        <p className="pc-panel-note">{t("面板只负责把插件包发给主机，运行与否由主机决定。")}</p>
      </header>
      {targets.length === 0 ? (
        <div className="pc-empty">
          <Empty
            icon={<Puzzle size={16} />}
            title={plugin.enabled ? t("还没有选择主机") : t("插件还没有下发")}
            hint={t("选择下发范围并保存后，这里显示每台主机的状态。")}
          />
        </div>
      ) : (
        <div className="pc-hostlist">
          {targets.map((tg) => {
            const state = targetState(tg);
            const error = tg.error || (tg.report && !tg.report.ok ? tg.report.error : "");
            return (
              <div key={tg.agent_id} className="pc-host">
                <span className={`plugin-dot ${tg.online ? "ok" : ""}`} title={tg.online ? t("在线") : t("离线")} />
                <Link to={`/hosts/${tg.agent_id}`} className="pc-host-name ellipsis">
                  {tg.agent_name}
                </Link>
                <span className={`pc-host-sub ellipsis ${error ? "err" : ""}`} title={error || undefined}>
                  {error || (tg.report ? t("上报于 {0}", ago(tg.report.ts)) : tg.online ? t("还没有上报") : t("离线"))}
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
            {t("在主机上信任")}
          </div>
          <ol className="pc-steps">
            {off && (
              <li>
                <p>
                  {tx(
                    "显示“主机未开启插件”的主机，先在 Agent 配置文件（默认 {0}）里加上这两行，然后重启 Agent。",
                    <code>/etc/acagent/config.yaml</code>,
                  )}
                </p>
                <CopyBox text={pluginsSnippet} />
              </li>
            )}
            {plugin.official && (
              <li>
                <p>
                  {t(
                    "这是 AxT-Team 签名的官方插件。在主机上执行一次下面的命令后，所有官方插件和它们以后的更新都会直接运行，不用逐个信任；第三方插件不受影响。",
                  )}
                </p>
                <CopyBox text={trustOfficialCommand} prompt="$" />
              </li>
            )}
            <li>
              <p>
                {plugin.official
                  ? t("也可以只信任这个版本。命令会先打印插件包的名称、作者、要运行的命令和文件列表，核对后输入 yes。")
                  : t(
                      "在显示“待信任”的主机上执行。命令会先打印这个插件包的名称、作者、要运行的命令和文件列表，核对后输入 yes。",
                    )}
              </p>
              <CopyBox text={trustCommand(plugin.id)} prompt="$" />
            </li>
            <li>
              <p>
                {tx(
                  "信任的是这个 sha256 对应的内容，以主机上命令打印的信息为准。两边的 ID 或内容对不上就不要信任；撤销用 {0}。",
                  <code>acagent plugin untrust</code>,
                )}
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
  const fields = plugin.config_schema?.fields?.length ? plugin.config_schema.fields : null;
  const [config, setConfig] = useState(plugin.config || "{}");
  const [form, setForm] = useState(() => withDefaults(fields ?? [], parseConfig(plugin.config)));
  const [saving, setSaving] = useState(false);

  const hosts = agents ?? [];
  const before = new Set(plugin.enabled ? plugin.targets.map((tg) => tg.agent_id) : []);
  const after = !enabled ? [] : all ? hosts.map((a) => a.id) : selected;
  const added = after.filter((id) => !before.has(id));
  const widens = added.length > 0 || (enabled && all && !(plugin.enabled && plugin.all_agents));

  const save = async () => {
    let parsed: unknown;
    if (fields) {
      const missing = missingRequired(fields, form);
      if (missing) {
        toast(t("请填写“{0}”", missing), "error");
        return;
      }
      parsed = form;
    } else {
      try {
        parsed = JSON.parse(config.trim() || "{}");
      } catch {
        parsed = null;
      }
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        toast(t("插件配置必须是一个 JSON 对象"), "error");
        return;
      }
    }
    if (widens) {
      const names = added.map((id) => hosts.find((a) => a.id === id)?.name ?? id);
      const first = await confirm({
        title: t("把 {0} 下发到主机", plugin.title),
        message: (
          <>
            {pluginRisk}
            <br />
            <br />
            {t("将下发到：{0}。", all ? t("全部主机（包括以后新增的主机）") : names.join(t("、")))}
          </>
        ),
        confirm: t("我了解风险，继续"),
        danger: true,
      });
      if (!first) {
        return;
      }
      const second = await confirm({
        title: t("再次确认"),
        message: t(
          "下发后，这些主机会下载插件包并等待信任。只有主机管理员在本机执行信任命令后插件才会运行；一旦运行，它造成的任何后果由你自己承担。确定要下发吗？",
        ),
        confirm: t("下发"),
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
      toast(widens ? t("已下发，等待主机信任") : t("已保存"));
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
    off: t("所有主机会停止并删除这个插件。"),
    some: t("只发给下面选中的主机。"),
    all: t("发给全部主机，包括以后新增的主机。"),
  };

  return (
    <section className="pc-panel pc-manage">
      <header className="pc-panel-head">
        <h2 className="pc-panel-title">{t("下发与配置")}</h2>
        <p className="pc-panel-note">{t("下发不等于运行：每台主机还要在本机信任。")}</p>
      </header>
      <div className="pc-field">
        <div className="pc-field-label">{t("下发范围")}</div>
        <Segmented<Scope>
          options={[
            { value: "off", label: t("不下发") },
            { value: "some", label: t("指定主机") },
            { value: "all", label: t("全部主机") },
          ]}
          value={scope}
          onChange={setScope}
        />
        <div className="pc-field-hint">{scopeHint[scope]}</div>
      </div>
      {scope === "some" && (
        <div className="pc-field">
          <div className="pc-field-label">
            {t("主机")} <span className="muted">{t("已选 {0} 台", selected.length)}</span>
          </div>
          <CheckList
            items={hosts.map((a) => ({
              id: a.id,
              label: a.name,
              meta: a.host_info.features?.plugins ? undefined : t("未开启插件"),
            }))}
            value={selected}
            onChange={setSelected}
            empty={t("还没有主机")}
          />
        </div>
      )}
      <div className="pc-field">
        <div className="pc-field-label">{t("插件配置")}</div>
        {fields ? (
          <PluginConfigForm fields={fields} value={form} onChange={setForm} />
        ) : (
          <>
            <textarea
              className="textarea mono pc-config"
              rows={6}
              value={config}
              onChange={(e) => setConfig(e.target.value)}
              spellCheck={false}
            />
            <div className="pc-field-hint">
              {tx(
                "一个 JSON 对象，原样交给插件（环境变量 {0} 指向的文件），含义由插件决定。",
                <code>ACAGENT_PLUGIN_CONFIG</code>,
              )}
            </div>
          </>
        )}
      </div>
      <footer className="pc-save">
        <span>{widens ? t("会多出要下发的主机，需要再确认一次风险。") : t("保存后立即生效。")}</span>
        <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
          {widens ? t("下发…") : t("保存")}
        </button>
      </footer>
    </section>
  );
}
