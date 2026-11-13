import { ArrowUpRight, Megaphone, Moon, Sun } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import type { DayUptime, PublicStatus, StatusSection, StatusTheme } from "../api/types";
import { Logo } from "../components/ui/Logo";
import { Progress } from "../components/ui/Progress";
import { StatusIcon } from "../components/ui/StatusIcon";
import { useApi } from "../hooks/useApi";
import { clock, rate, shortDate } from "../lib/format";
import { isSandboxed, resolveTheme, safeHref, sectionMeta, themeVars } from "../lib/statusTheme";

function ratio(days: DayUptime[]): number {
  const total = days.reduce((s, d) => s + d.total, 0);
  const ok = days.reduce((s, d) => s + d.ok, 0);
  return total === 0 ? -1 : ok / total;
}

function pctText(r: number): string {
  return r < 0 ? "—" : `${(r * 100).toFixed(2)}%`;
}

function UptimeBars({ days, compact }: { days: DayUptime[]; compact?: boolean }) {
  return (
    <div className={`uptime-bars ${compact ? "compact" : ""}`}>
      {days.map((d) => {
        const r = d.total === 0 ? -1 : d.ok / d.total;
        const cls = r < 0 ? "none" : r < 0.95 ? "bad" : r < 0.995 ? "warn" : "";
        const tip = r < 0 ? `${shortDate(d.day)}\n无数据` : `${shortDate(d.day)}\n${pctText(r)} · ${d.total} 次检查`;
        return <span key={d.day} className={cls} data-tip={tip} />;
      })}
    </div>
  );
}

const lightQuery = "(prefers-color-scheme: light)";

function usePrefersLight(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(lightQuery);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(lightQuery).matches,
  );
}

// The editor in the console frames the page with ?preview and sends it the
// draft theme and the data to show.
function isPreview(): boolean {
  return window.parent !== window && new URLSearchParams(window.location.search).has("preview");
}

interface PreviewMessage {
  type?: string;
  data?: PublicStatus;
  theme?: StatusTheme;
}

declare global {
  interface Window {
    // read by custom JavaScript on the status page
    ACStatus?: { version: 1; data: PublicStatus; theme: StatusTheme; preview: boolean };
  }
}

function upsertHead<T extends HTMLElement>(id: string, create: () => T): T {
  let el = document.getElementById(id) as T | null;
  if (!el) {
    el = create();
    el.id = id;
    document.head.appendChild(el);
  }
  return el;
}

// StatusPage is the public status page: the default page of hosts and
// monitors flagged public at /status, a group's page at /status/:slug, or,
// on a group's own domain, that group at every path (slug passed in).
// acserver serves it in a CSP sandbox so custom code cannot reach the console.
export function StatusPage({ slug: fixed }: { slug?: string }) {
  const params = useParams();
  const slug = fixed ?? params.slug;
  const preview = useMemo(isPreview, []);
  const sandboxed = useMemo(isSandboxed, []);
  const status = useApi<PublicStatus>(
    preview ? null : slug ? `/api/public/status/${encodeURIComponent(slug)}` : "/api/public/status",
    15000,
  );
  const [posted, setPosted] = useState<PreviewMessage>({});

  useEffect(() => {
    if (!preview) {
      return;
    }
    const onMessage = (e: MessageEvent) => {
      const msg = e.data as PreviewMessage;
      if (e.source !== window.parent || msg?.type !== "acstatus:preview") {
        return;
      }
      setPosted((p) => ({ data: msg.data ?? p.data, theme: msg.theme ?? p.theme }));
    };
    window.addEventListener("message", onMessage);
    window.parent.postMessage({ type: "acstatus:ready" }, window.location.origin);
    return () => window.removeEventListener("message", onMessage);
  }, [preview]);

  const s = preview ? posted.data : status.data;
  const themeJSON = JSON.stringify((preview ? posted.theme : undefined) ?? s?.theme ?? {});
  const theme = useMemo(() => JSON.parse(themeJSON) as StatusTheme, [themeJSON]);
  const resolved = resolveTheme(theme);
  const group = s?.group;

  const prefersLight = usePrefersLight();
  const [visitorMode, setVisitorMode] = useState<"light" | "dark" | null>(null);
  const mode = visitorMode ?? (resolved.mode === "auto" ? (prefersLight ? "light" : "dark") : resolved.mode);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const vars = themeVars(theme, mode);
    root.dataset.theme = mode;
    for (const [k, v] of Object.entries(vars)) {
      root.style.setProperty(k, v);
    }
    return () => {
      for (const k of Object.keys(vars)) {
        root.style.removeProperty(k);
      }
    };
  }, [theme, mode]);

  useEffect(() => {
    upsertHead("sp-custom-css", () => document.createElement("style")).textContent = theme.css ?? "";
  }, [theme.css]);

  useEffect(() => {
    if (!theme.favicon_url) {
      return;
    }
    const link = document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
    const before = link?.href;
    if (link) {
      link.href = theme.favicon_url;
      link.removeAttribute("type");
    }
    return () => {
      if (link && before) {
        link.href = before;
      }
    };
  }, [theme.favicon_url]);

  useEffect(() => {
    document.title = theme.title || (group ? `${group.name} · 状态` : "服务状态");
  }, [theme.title, group]);

  // Custom JavaScript runs once per page load, only in the sandbox. It can
  // read window.ACStatus and listen for "acstatus:update" after each refresh.
  const ranJS = useRef<string | null>(null);
  useEffect(() => {
    if (!s) {
      return;
    }
    window.ACStatus = { version: 1, data: s, theme, preview };
    const js = theme.js ?? "";
    if (sandboxed && ranJS.current === null) {
      ranJS.current = js;
      if (js) {
        const el = document.createElement("script");
        el.dataset.acstatus = "custom";
        el.textContent = js;
        document.body.appendChild(el);
      }
    } else if (sandboxed && ranJS.current !== js && !preview) {
      window.location.reload();
      return;
    }
    window.dispatchEvent(new CustomEvent("acstatus:update", { detail: s }));
  }, [s, theme, sandboxed, preview]);

  if (status.error && !s) {
    return (
      <div className="sp" data-bg={resolved.background}>
        <div className="sp-main sp-container">
          <div className="status-hero sp-hero bad">
            <StatusIcon state="offline" size={28} />
            <div>
              <h2>状态页不存在</h2>
              <div className="meta">
                <span>链接可能已失效，或该分组未公开</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const n = resolved.uptimeDays;
  const days = (s?.days ?? []).slice(-n);
  const downMonitors = s ? s.monitors.filter((m) => m.state === "down").length : 0;
  const offlineAgents = s ? s.agents.filter((a) => !a.online).length : 0;
  const problems = downMonitors + offlineAgents;

  let headline = "加载中…";
  if (s && problems === 0) {
    headline = "所有系统运行正常";
  } else if (s) {
    const parts: string[] = [];
    if (downMonitors > 0) {
      parts.push(`${downMonitors} 个服务故障`);
    }
    if (offlineAgents > 0) {
      parts.push(`${offlineAgents} 个节点离线`);
    }
    headline = parts.join("，");
  }

  const nodeGroups = new Map<string, NonNullable<typeof s>["agents"]>();
  for (const a of s?.agents ?? []) {
    const key = a.group || "节点";
    nodeGroups.set(key, [...(nodeGroups.get(key) ?? []), a]);
  }
  const compact = theme.node_style === "compact";

  const sections: Record<StatusSection, ReactNode> = {
    summary: (
      <div className={`status-hero sp-hero ${problems > 0 ? "bad" : ""}`}>
        <StatusIcon state={!s ? "pending" : problems > 0 ? "down" : "up"} size={28} />
        <div>
          <h2>{headline}</h2>
          <div className="meta">
            <span>
              {n} 天可用率 {pctText(ratio(days))}
            </span>
            {s && <span>更新于 {clock(s.server_time)}</span>}
          </div>
        </div>
      </div>
    ),
    uptime: days.length > 0 && (
      <>
        <div className="section-head">
          <div className="section-title">
            总体可用率
            <span className="muted">{n}d</span>
          </div>
          <span className="mono muted">{pctText(ratio(days))}</span>
        </div>
        <UptimeBars days={days} />
        <div className="uptime-axis">
          <span>{shortDate(days[0].day)}</span>
          <span>{shortDate(days[Math.floor(days.length / 2)].day)}</span>
          <span>今天</span>
        </div>
      </>
    ),
    services: s && s.monitors.length > 0 && (
      <>
        <div className="section-head">
          <div className="section-title">
            服务
            <span className="muted">{s.monitors.length}</span>
          </div>
        </div>
        {s.monitors.map((m) => {
          const md = m.days.slice(-n);
          return (
            <div className="svc sp-service" key={m.name} data-state={m.state}>
              <div style={{ minWidth: 0 }}>
                <div className="svc-name">
                  <StatusIcon state={m.state === "down" ? "down" : m.state === "up" ? "up" : "pending"} />
                  <span className="ellipsis">{m.name}</span>
                </div>
                <div className="lrow-sub mono">
                  {m.type.toUpperCase()} · {pctText(ratio(md))}
                </div>
              </div>
              <UptimeBars days={md} compact />
              <div className={`svc-state ${m.state === "down" ? "bad" : ""}`}>
                {m.state === "down" ? "故障" : m.state === "up" ? "正常" : "等待"}
              </div>
            </div>
          );
        })}
      </>
    ),
    nodes: nodeGroups.size > 0 && (
      <>
        {[...nodeGroups.entries()].map(([label, agents]) => (
          <div key={label} className="sp-node-group">
            <div className="svc-group-label">{label}</div>
            {compact ? (
              <div className="sp-node-grid">
                {agents.map((a) => (
                  <div className={`sp-node sp-node-card ${a.online ? "" : "off"}`} key={a.name}>
                    <StatusIcon state={a.online ? "up" : "offline"} />
                    <div style={{ minWidth: 0 }}>
                      <div className="ellipsis">{a.name}</div>
                      <div className="lrow-sub mono ellipsis">
                        {a.online ? `CPU ${a.cpu.toFixed(0)}% · ↓ ${rate(a.net_in)}` : "离线"}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              agents.map((a) => (
                <div className="svc sp-node" key={a.name} data-online={a.online}>
                  <div style={{ minWidth: 0 }}>
                    <div className="svc-name">
                      <StatusIcon state={a.online ? "up" : "offline"} />
                      <span className="ellipsis">{a.name}</span>
                    </div>
                    <div className="lrow-sub mono">
                      ↓ {rate(a.net_in)} · ↑ {rate(a.net_out)}
                    </div>
                  </div>
                  <div className="node-meters">
                    <Progress label="CPU" value={a.cpu} />
                    <Progress label="MEM" value={a.mem_pct} />
                    <Progress label="DISK" value={a.disk_pct} />
                  </div>
                  <div className={`svc-state ${a.online ? "" : "bad"}`}>{a.online ? "在线" : "离线"}</div>
                </div>
              ))
            )}
          </div>
        ))}
      </>
    ),
  };

  const links = (theme.links ?? []).filter((l) => safeHref(l.url));
  const title = theme.title || group?.name;
  const codeBlocked = !sandboxed && !!(theme.js || theme.header_html || theme.footer_html);

  return (
    <div className="sp" data-bg={resolved.background} data-preset={resolved.presetKey} data-mode={mode}>
      {preview && codeBlocked && (
        <div className="sp-dev-note">
          当前页面不在沙箱中（开发服务器），自定义 HTML 和 JavaScript 不会运行；通过 acserver 访问时会正常生效。
        </div>
      )}
      <header className="status-top sp-header">
        <div className="status-top-inner sp-container">
          <div className="sp-brand">
            {theme.logo_url && <img className="sp-logo" src={theme.logo_url} alt="" />}
            {title ? <span className="status-brand sp-title">{title}</span> : !theme.logo_url && <Logo />}
          </div>
          <nav className="sp-links">
            {links.map((l) => (
              <a key={`${l.label}${l.url}`} href={safeHref(l.url)} target="_blank" rel="noreferrer">
                {l.label}
              </a>
            ))}
            {theme.mode_toggle && (
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                onClick={() => setVisitorMode(mode === "dark" ? "light" : "dark")}
                aria-label="切换浅色或深色"
              >
                {mode === "dark" ? <Sun size={14} /> : <Moon size={14} />}
              </button>
            )}
            {!fixed && !theme.hide_console && (
              <a className="btn btn-ghost btn-sm" href="/">
                控制台
                <ArrowUpRight size={12} />
              </a>
            )}
          </nav>
        </div>
      </header>
      {sandboxed && theme.header_html && (
        <div className="sp-custom sp-custom-header" dangerouslySetInnerHTML={{ __html: theme.header_html }} />
      )}

      <main className="status-wrap sp-main sp-container">
        {theme.announcement && (
          <div className={`sp-announcement tone-${theme.announcement_tone || "info"}`}>
            <Megaphone size={15} />
            <span>{theme.announcement}</span>
          </div>
        )}
        {group?.description && <p className="status-desc sp-desc">{group.description}</p>}
        {resolved.sections.map(
          (key) =>
            sections[key] && (
              <section key={key} className={`sp-section sp-${key}`} data-section={key} aria-label={sectionMeta[key]}>
                {sections[key]}
              </section>
            ),
        )}
        {sandboxed && theme.footer_html && (
          <div className="sp-custom sp-custom-footer" dangerouslySetInnerHTML={{ __html: theme.footer_html }} />
        )}
        <footer className="status-foot sp-footer">
          <span>{theme.footer || (theme.hide_powered ? "" : "Powered by ACAgent")}</span>
          <span>{theme.footer && !theme.hide_powered && "Powered by ACAgent · "}每 15 秒自动刷新</span>
        </footer>
      </main>
    </div>
  );
}
