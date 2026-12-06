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
import { pluginRisk, pluginSettingsPath, shortId } from "../lib/plugins";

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
      title: `卸载 ${p.title}`,
      message:
        "面板会删除插件包和它上报的数据，主机会停止并删除这个插件。主机上的信任记录需要用 acagent plugin untrust 手动清除。",
      confirm: "卸载",
      danger: true,
    });
    if (!ok) {
      return;
    }
    try {
      await api.del(`/api/plugins/${p.id}`);
      await reload();
      toast(`已卸载 ${p.title}`);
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
      title: "安装第三方插件",
      message: pluginRisk,
      confirm: "我了解风险，继续",
      danger: true,
    });
    if (!first) {
      return false;
    }
    return confirm({
      title: `确认安装 ${what}`,
      message: (
        <>
          {detail}
          <br />
          <br />
          安装只是把插件包保存到面板，不会发给任何主机。之后下发到主机时会再次确认，并且每台主机都要由管理员在本机执行信任命令后才会运行。
        </>
      ),
      confirm: "安装",
      danger: true,
    });
  };

  const done = async (p: Plugin, replaced: boolean) => {
    await reload();
    toast(replaced ? `${p.title} 已更新到 ${p.version}，主机需要重新信任` : `已安装 ${p.title}`);
    navigate(pluginSettingsPath(p));
  };

  const install = async (e: PluginIndexEntry) => {
    const old = installedByName.get(e.name);
    const ok = await acceptRisk(
      `${e.title} ${e.version}`,
      `来源：${e.url}。作者“${e.author || "未填写"}”和描述由插件仓库提供，未经验证。${
        old ? `这会替换已安装的 ${old.version}，新版本是另一个 sha256，所有主机都要重新信任。` : ""
      }`,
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
      `你正在上传本地文件 ${file.name}（${bytes(file.size)}）。手动上传的插件没有经过任何仓库，请确认它来自你信任的开发者。`,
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
          <h1 className="page-title">插件商店</h1>
          <p className="page-sub">
            已安装 <b>{plugins.length}</b> 个
            {isAdmin && (
              <>
                ，商店 <b>{storeCount}</b> 个
              </>
            )}
          </p>
        </div>
        <div className="page-actions admin-only">
          <button type="button" className="btn" onClick={() => setEditIndex(true)} title="插件仓库">
            <Settings2 size={14} />
            <span className="btn-text">插件仓库</span>
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== ""}
            onClick={() => fileInput.current?.click()}
          >
            <Upload size={14} />
            {busy === "upload" ? "上传中…" : "上传插件包"}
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
            { value: "installed", label: "已安装", count: plugins.length },
            { value: "store", label: "商店", count: storeCount },
          ]}
        />
        <div className="plugin-toolbar-end">
          <SearchInput value={query} onChange={setQuery} placeholder="搜索插件…" />
          {tab === "store" && isAdmin && (
            <button
              type="button"
              className="btn btn-icon"
              onClick={() => void store.reload()}
              title="刷新插件仓库"
              aria-label="刷新插件仓库"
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
            <b>第三方插件以 Agent 服务的权限运行</b>
            <span>{pluginRisk}</span>
          </div>
        </div>
      )}

      {tab === "installed" ? (
        installed.length === 0 ? (
          <div className="card">
            <Empty
              icon={<Puzzle size={16} />}
              title={plugins.length === 0 ? "还没有安装插件" : "没有匹配的插件"}
              hint={
                plugins.length === 0
                  ? "从商店安装，或上传一个插件包。安装后每个插件在侧边栏有自己的页面，设置在这里。"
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
                      <Puzzle size={16} />
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div className="plugin-title ellipsis">
                        {p.title} <span className="plugin-version">{p.version}</span>
                      </div>
                      <div className="plugin-status ellipsis">
                        <span className={`plugin-dot ${tone}`} />
                        <span className="plugin-state">
                          {p.panel_only
                            ? "只有页面"
                            : !p.enabled
                              ? "未下发"
                              : `${running}/${p.targets.length} 台运行中`}
                        </span>
                        {waiting > 0 && <span className="plugin-waiting">{waiting} 台待信任</span>}
                        <span className="mono">{p.name}</span>
                        <span className="hide-sm">{p.author || "未填写作者"}</span>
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
                        data-tip="插件主页"
                        aria-label="插件主页"
                      >
                        <ExternalLink size={14} />
                      </a>
                    ) : (
                      <Link
                        to={pluginPath(p)}
                        className="btn btn-ghost btn-icon btn-sm"
                        data-tip="插件页面"
                        aria-label="插件页面"
                      >
                        <AppWindow size={14} />
                      </Link>
                    )}
                    {isAdmin && (
                      <>
                        <Link
                          to={pluginSettingsPath(p)}
                          className="btn btn-ghost btn-icon btn-sm"
                          data-tip="设置"
                          aria-label="设置"
                        >
                          <Settings2 size={14} />
                        </Link>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon btn-sm"
                          data-tip="删除"
                          aria-label="删除"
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
          <Empty icon={<Store size={16} />} title="只有管理员可以浏览商店和安装插件" />
        </div>
      ) : store.loading ? (
        <div className="card">
          <Empty icon={<Store size={16} />} title="正在读取插件仓库…" />
        </div>
      ) : store.data?.error || store.error ? (
        <div className="card">
          <Empty
            icon={<Store size={16} />}
            title="读取插件仓库失败"
            hint={store.data?.error || store.error}
            action={
              <button type="button" className="btn" onClick={() => setEditIndex(true)}>
                设置插件仓库
              </button>
            }
          />
        </div>
      ) : entries.length === 0 ? (
        <div className="card">
          <Empty
            icon={<Store size={16} />}
            title={store.data?.index_url ? "仓库里没有匹配的插件" : "还没有设置插件仓库"}
            hint={
              store.data?.index_url
                ? undefined
                : "插件仓库是一个列出插件包地址和 sha256 的 JSON 文件。填入社区仓库的地址，或直接上传插件包。"
            }
            action={
              <button type="button" className="btn" onClick={() => setEditIndex(true)}>
                设置插件仓库
              </button>
            }
          />
        </div>
      ) : (
        <div className="plugin-grid">
          {entries.map((e) => {
            const old = installedByName.get(e.name);
            const same = old?.id === e.sha256;
            return (
              <div key={e.sha256} className="plugin-card">
                <div className="plugin-head">
                  <span className="plugin-icon">
                    <Puzzle size={16} />
                  </span>
                  <div className="plugin-title-line">
                    <span className="plugin-title ellipsis">{e.title}</span>
                    <span className="plugin-version">{e.version}</span>
                    <Badge tone="amber">第三方</Badge>
                  </div>
                </div>
                <p className="plugin-desc">{e.description || "没有描述"}</p>
                <div className="plugin-meta">
                  <span className="ellipsis">{e.author || "未填写作者"}</span>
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
                      title="插件主页"
                    >
                      <ExternalLink size={14} />
                    </a>
                  ) : (
                    <span />
                  )}
                  {same ? (
                    <Link to={pluginPath(e)} className="btn btn-sm plugin-action">
                      已安装
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary plugin-action"
                      disabled={busy !== ""}
                      onClick={() => void install(e)}
                      title={old ? `当前 ${old.version}` : undefined}
                    >
                      {busy === e.sha256 ? "安装中…" : old ? "更新" : "安装"}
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
      crumb="插件商店"
      title="插件仓库"
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            保存
          </button>
        </>
      }
    >
      <div className="stack">
        <Field
          label="仓库索引地址"
          hint="一个 JSON 文件的 http(s) 地址，由面板服务器读取。留空则只能手动上传插件包。"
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
            仓库由第三方维护。仓库里的名称、作者和描述都是仓库自己写的，ACAgent 不会验证，也不审核其中的插件。
          </span>
        </div>
      </div>
    </Modal>
  );
}
