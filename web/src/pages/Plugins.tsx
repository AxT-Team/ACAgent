import {
  AppWindow,
  ExternalLink,
  Puzzle,
  RefreshCw,
  Settings2,
  ShieldAlert,
  Store,
  Trash2,
  Upload,
} from "lucide-react";
import { PluginIcon } from "../components/ui/PluginIcon";
import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api/client";
import type { Plugin, PluginIndexEntry, PluginStore } from "../api/types";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { pluginPath } from "../components/layout/nav";
import { Badge } from "../components/ui/Badge";
import { Empty } from "../components/ui/Empty";
import { Field, Segmented } from "../components/ui/Field";
import { Modal } from "../components/ui/Modal";
import { SearchInput } from "../components/ui/SearchInput";
import { useApi } from "../hooks/useApi";
import { useAuth } from "../hooks/useAuth";
import { usePlugins } from "../hooks/usePlugins";
import { bytes } from "../lib/format";
import { compareVersions, pluginRisk, pluginSettingsPath, shortId } from "../lib/plugins";
import { t, tServer } from "../i18n";
import { tx } from "../i18n/tx";

type Tab = "installed" | "store";

export function PluginsPage() {
  const { isAdmin } = useAuth();
  const { plugins, reload } = usePlugins();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>(isAdmin ? "store" : "installed");

  const remove = async (p: Plugin) => {
    const ok = await confirm({
      title: t("卸载 {0}", p.title),
      message: t(
        "面板会删除插件包和它上报的数据，主机会停止并删除这个插件。主机上的信任记录需要用 acagent plugin untrust 手动清除。",
      ),
      confirm: t("卸载"),
      danger: true,
    });
    if (!ok) {
      return;
    }
    try {
      await api.del(`/api/plugins/${p.id}`);
      await reload();
      toast(t("已卸载 {0}", p.title));
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState("");
  const [editIndex, setEditIndex] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // the index is fetched by the server, which only admins may trigger
  const store = useApi<PluginStore>(isAdmin ? "/api/plugins/store" : null);

  const installedByName = new Map(plugins.map((p) => [p.name, p]));
  const needle = query.trim().toLowerCase();
  const match = (p: { name: string; title: string; description: string; author: string }) =>
    !needle || [p.name, p.title, p.description, p.author].some((v) => v.toLowerCase().includes(needle));

  // Both ways of installing ask twice: once about what a plugin is, once
  // about this specific package.
  const acceptRisk = async (what: string, detail: string) => {
    const first = await confirm({
      title: t("安装第三方插件"),
      message: pluginRisk,
      confirm: t("我了解风险，继续"),
      danger: true,
    });
    if (!first) {
      return false;
    }
    return confirm({
      title: t("确认安装 {0}", what),
      message: (
        <>
          {detail}
          <br />
          <br />
          {t(
            "安装只是把插件包保存到面板，不会发给任何主机。之后下发到主机时会再次确认，并且每台主机都要由管理员在本机执行信任命令后才会运行。",
          )}
        </>
      ),
      confirm: t("安装"),
      danger: true,
    });
  };

  const done = async (p: Plugin, replaced: boolean) => {
    await reload();
    toast(replaced ? t("{0} 已更新到 {1}，主机需要重新信任", p.title, p.version) : t("已安装 {0}", p.title));
    navigate(pluginSettingsPath(p));
  };

  const install = async (e: PluginIndexEntry) => {
    const old = installedByName.get(e.name);
    const ok = await acceptRisk(
      `${e.title} ${e.version}`,
      t(
        "来源：{0}。作者“{1}”和描述由插件仓库提供，未经验证。{2}",
        e.url,
        e.author || t("未填写"),
        old ? t("这会替换已安装的 {0}，新版本是另一个 sha256，所有主机都要重新信任。", old.version) : "",
      ),
    );
    if (!ok) {
      return;
    }
    setBusy(e.sha256);
    try {
      await done(await api.post<Plugin>("/api/plugins/install", { sha256: e.sha256, accept_risk: true }), !!old);
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy("");
    }
  };

  const upload = async (file: File) => {
    const ok = await acceptRisk(
      file.name,
      t(
        "你正在上传本地文件 {0}（{1}）。手动上传的插件没有经过任何仓库，请确认它来自你信任的开发者。",
        file.name,
        bytes(file.size),
      ),
    );
    if (!ok) {
      return;
    }
    setBusy("upload");
    try {
      const names = new Set(plugins.map((p) => p.name));
      const p = await api.upload<Plugin>("/api/plugins/upload?accept_risk=1", file);
      await done(p, names.has(p.name));
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy("");
    }
  };

  const installed = plugins.filter(match);
  const entries = (store.data?.plugins ?? []).filter(match);
  const storeCount = store.data?.plugins.length ?? 0;

  return (
    <div className="page">
      <div className="page-head page-head-row">
        <div>
          <h1 className="page-title">{t("插件商店")}</h1>
          <p className="page-sub">
            {isAdmin
              ? tx("已安装 {0} 个，商店 {1} 个", <b>{plugins.length}</b>, <b>{storeCount}</b>)
              : tx("已安装 {0} 个", <b>{plugins.length}</b>)}
          </p>
        </div>
        <div className="page-actions admin-only">
          <button type="button" className="btn" onClick={() => setEditIndex(true)} title={t("插件仓库")}>
            <Settings2 size={14} />
            <span className="btn-text">{t("插件仓库")}</span>
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== ""}
            onClick={() => fileInput.current?.click()}
          >
            <Upload size={14} />
            {busy === "upload" ? t("上传中…") : t("上传插件包")}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".zip,application/zip"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) {
                void upload(file);
              }
            }}
          />
        </div>
      </div>

      <div className="toolbar toolbar-wrap plugin-toolbar">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "installed", label: t("已安装"), count: plugins.length },
            { value: "store", label: t("商店"), count: storeCount },
          ]}
        />
        <div className="plugin-toolbar-end">
          <SearchInput value={query} onChange={setQuery} placeholder={t("搜索插件…")} />
          {tab === "store" && isAdmin && (
            <button
              type="button"
              className="btn btn-icon"
              onClick={() => void store.reload()}
              title={t("刷新插件仓库")}
              aria-label={t("刷新插件仓库")}
            >
              <RefreshCw size={14} />
            </button>
          )}
        </div>
      </div>

      {tab === "store" && (
        <div className="notice plugin-risk">
          <ShieldAlert size={15} />
          <div className="plugin-risk-text">
            <b>{t("第三方插件以 Agent 服务的权限运行")}</b>
            <span>{pluginRisk}</span>
          </div>
        </div>
      )}

      {tab === "installed" ? (
        installed.length === 0 ? (
          <div className="card">
            <Empty
              icon={<Puzzle size={16} />}
              title={plugins.length === 0 ? t("还没有安装插件") : t("没有匹配的插件")}
              hint={
                plugins.length === 0
                  ? t("从商店安装，或上传一个插件包。安装后每个插件在侧边栏有自己的页面，设置在这里。")
                  : undefined
              }
            />
          </div>
        ) : (
          <div className="list-card">
            {installed.map((p) => {
              const running = p.targets.filter((t) => t.state === "running").length;
              const waiting = p.targets.filter((t) => t.state === "untrusted").length;
              const tone = p.panel_only || !p.enabled ? "off" : running > 0 ? "ok" : "warn";
              return (
                <div
                  key={p.id}
                  className="lrow clickable plugin-row"
                  onClick={() => navigate(isAdmin ? pluginSettingsPath(p) : pluginPath(p))}
                >
                  <div className="plugin-head">
                    <span className="plugin-icon">
                      <PluginIcon name={p.icon} size={16} />
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div className="plugin-title ellipsis">
                        {p.title} <span className="plugin-version">{p.version}</span>
                      </div>
                      <div className="plugin-status ellipsis">
                        <span className={`plugin-dot ${tone}`} />
                        <span className="plugin-state">
                          {p.panel_only
                            ? t("只有页面")
                            : !p.enabled
                              ? t("未下发")
                              : t("{0}/{1} 台运行中", running, p.targets.length)}
                        </span>
                        {waiting > 0 && <span className="plugin-waiting">{t("{0} 台待信任", waiting)}</span>}
                        <span className="mono">{p.name}</span>
                        <span className="hide-sm">{p.author || t("未填写作者")}</span>
                      </div>
                    </div>
                  </div>
                  <div className="plugin-row-actions" onClick={(e) => e.stopPropagation()}>
                    {p.homepage ? (
                      <a
                        href={p.homepage}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="btn btn-ghost btn-icon btn-sm"
                        data-tip={t("插件主页")}
                        aria-label={t("插件主页")}
                      >
                        <ExternalLink size={14} />
                      </a>
                    ) : (
                      <Link
                        to={pluginPath(p)}
                        className="btn btn-ghost btn-icon btn-sm"
                        data-tip={t("插件页面")}
                        aria-label={t("插件页面")}
                      >
                        <AppWindow size={14} />
                      </Link>
                    )}
                    {isAdmin && (
                      <>
                        <Link
                          to={pluginSettingsPath(p)}
                          className="btn btn-ghost btn-icon btn-sm"
                          data-tip={t("设置")}
                          aria-label={t("设置")}
                        >
                          <Settings2 size={14} />
                        </Link>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon btn-sm"
                          data-tip={t("删除")}
                          aria-label={t("删除")}
                          onClick={() => void remove(p)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : !isAdmin ? (
        <div className="card">
          <Empty icon={<Store size={16} />} title={t("只有管理员可以浏览商店和安装插件")} />
        </div>
      ) : store.loading ? (
        <div className="card">
          <Empty icon={<Store size={16} />} title={t("正在读取插件仓库…")} />
        </div>
      ) : store.data?.error || store.error ? (
        <div className="card">
          <Empty
            icon={<Store size={16} />}
            title={t("读取插件仓库失败")}
            hint={tServer(store.data?.error) || store.error}
            action={
              <button type="button" className="btn" onClick={() => setEditIndex(true)}>
                {t("设置插件仓库")}
              </button>
            }
          />
        </div>
      ) : entries.length === 0 ? (
        <div className="card">
          <Empty
            icon={<Store size={16} />}
            title={store.data?.index_url ? t("仓库里没有匹配的插件") : t("还没有设置插件仓库")}
            hint={
              store.data?.index_url
                ? undefined
                : t("插件仓库是一个列出插件包地址和 sha256 的 JSON 文件。填入社区仓库的地址，或直接上传插件包。")
            }
            action={
              <button type="button" className="btn" onClick={() => setEditIndex(true)}>
                {t("设置插件仓库")}
              </button>
            }
          />
        </div>
      ) : (
        <div className="plugin-grid">
          {entries.map((e) => {
            const old = installedByName.get(e.name);
            // only a newer version is an update; a rebuilt package of the
            // same version is not
            const current = old !== undefined && (old.id === e.sha256 || compareVersions(e.version, old.version) <= 0);
            return (
              <div key={e.sha256} className="plugin-card">
                <div className="plugin-head">
                  <span className="plugin-icon">
                    <PluginIcon name={e.icon} size={16} />
                  </span>
                  <div className="plugin-title-line">
                    <span className="plugin-title ellipsis">{e.title}</span>
                    <span className="plugin-version">{e.version}</span>
                    {e.official ? <Badge tone="green">{t("官方")}</Badge> : <Badge tone="amber">{t("第三方")}</Badge>}
                  </div>
                </div>
                <p className="plugin-desc">{e.description || t("没有描述")}</p>
                <div className="plugin-meta">
                  <span className="ellipsis">{e.author || t("未填写作者")}</span>
                  <span className="mono" title={e.sha256}>
                    {shortId(e.sha256)}
                  </span>
                  <span>{bytes(e.size)}</span>
                </div>
                <div className="plugin-foot">
                  {e.homepage ? (
                    <a
                      href={e.homepage}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="btn btn-ghost btn-icon btn-sm"
                      title={t("插件主页")}
                    >
                      <ExternalLink size={14} />
                    </a>
                  ) : (
                    <span />
                  )}
                  {current ? (
                    <Link
                      to={pluginPath(e)}
                      className="btn btn-sm plugin-action"
                      title={old.version !== e.version ? t("当前 {0}", old.version) : undefined}
                    >
                      {t("已安装")}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary plugin-action"
                      disabled={busy !== ""}
                      onClick={() => void install(e)}
                      title={old ? t("当前 {0}，新版本 {1}", old.version, e.version) : undefined}
                    >
                      {busy === e.sha256 ? t("安装中…") : old ? t("更新") : t("安装")}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editIndex && (
        <IndexModal
          url={store.data?.index_url ?? ""}
          onClose={() => setEditIndex(false)}
          onSaved={() => {
            setEditIndex(false);
            setTab("store");
            void store.reload();
          }}
        />
      )}
    </div>
  );
}

function IndexModal({ url, onClose, onSaved }: { url: string; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [value, setValue] = useState(url);
  const save = async () => {
    try {
      await api.put("/api/plugins/store", { index_url: value.trim() });
      onSaved();
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };
  return (
    <Modal
      open
      crumb={t("插件商店")}
      title={t("插件仓库")}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("取消")}
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            {t("保存")}
          </button>
        </>
      }
    >
      <div className="stack">
        <Field
          label={t("仓库索引地址")}
          hint={t("一个 JSON 文件的 http(s) 地址，由面板服务器读取。留空则只能手动上传插件包。")}
          full
        >
          <input
            className="input mono"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="https://example.com/acagent-plugins/index.json"
            autoFocus
          />
        </Field>
        <div className="notice plugin-risk">
          <ShieldAlert size={14} />
          <span>
            {t("仓库由第三方维护。仓库里的名称、作者和描述都是仓库自己写的，ACAgent 不会验证，也不审核其中的插件。")}
          </span>
        </div>
      </div>
    </Modal>
  );
}
