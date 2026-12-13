import { ArrowUpRight, ChevronRight, Megaphone, Moon, Sun } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import type { DayUptime, PublicStatus, StatusSection, StatusTheme } from "../api/types";
import { Logo } from "../components/ui/Logo";
import { Progress } from "../components/ui/Progress";
import { StatusIcon } from "../components/ui/StatusIcon";
import { useApi } from "../hooks/useApi";
import { clock, rate, shortDate } from "../lib/format";
import {
  isSandboxed,
  refreshLabel,
  resolveTheme,
  safeHref,
  sectionMeta,
  themeVars,
  zoneQuery,
} from "../lib/statusTheme";
import { t } from "../i18n";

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
        const tip =
          r < 0
            ? t("{0}\n无数据", shortDate(d.day))
            : t("{0}\n{1} · {2} 次检查", shortDate(d.day), pctText(r), d.total);
        return <span key={d.day} className={cls} data-tip={tip} />;
      })}
    </div>
  );
}

type PublicMonitor = PublicStatus["monitors"][number];
type Check = { ts: number; ok: boolean };
type BarMode = "recent" | "daily";

const checkSlots = 40;

// CheckBars shows one bar per recent check, newest on the right; slots
// without a check yet stay empty on the left. A slot of a group is down when
// any of its monitors' checks in that slot failed.
function CheckBars({ lists }: { lists: Check[][] }) {
  const slots = Array.from({ length: checkSlots }, (_, i) => {
    const back = checkSlots - i;
    const checks = lists.map((l) => l[l.length - back]).filter(Boolean);
    return checks.length === 0
      ? null
      : { ts: Math.max(...checks.map((c) => c.ts)), down: checks.filter((c) => !c.ok).length, n: checks.length };
  });
  return (
    <div className="uptime-bars compact">
      {slots.map((c, i) => {
        if (!c) {
          return <span key={i} className="none" />;
        }
        const state = c.down === 0 ? t("正常") : lists.length > 1 ? t("{0} 项故障", c.down) : t("故障");
        const cls = c.down === 0 ? "" : c.down < c.n ? "warn" : "bad";
        return <span key={i} className={cls} data-tip={`${clock(c.ts)}\n${state}`} />;
      })}
    </div>
  );
}

function uptime24h(monitors: PublicMonitor[]): number {
  const known = monitors.filter((m) => m.uptime_24h >= 0);
  return known.length === 0 ? -1 : known.reduce((s, m) => s + m.uptime_24h, 0) / known.length;
}

type ServiceBlock =
  { kind: "group"; name: string; monitors: PublicMonitor[] } | { kind: "monitor"; monitor: PublicMonitor };

// serviceBlocks lays out the services in the order the server sent them: on
// the default page, monitors that belong to a public group are folded into
// that group, shown where its first monitor is; the rest stand alone.
function serviceBlocks(s: PublicStatus): ServiceBlock[] {
  const groups = (s.service_groups ?? []).filter((g) => g.monitors.some((i) => s.monitors[i]));
  const grouped = new Set(groups.flatMap((g) => g.monitors));
  const shown = new Set<number>();
  const blocks: ServiceBlock[] = [];
  s.monitors.forEach((m, i) => {
    groups.forEach((g, gi) => {
      if (!shown.has(gi) && g.monitors.includes(i)) {
        shown.add(gi);
        blocks.push({ kind: "group", name: g.name, monitors: g.monitors.map((j) => s.monitors[j]).filter(Boolean) });
      }
    });
    if (!grouped.has(i)) {
      blocks.push({ kind: "monitor", monitor: m });
    }
  });
  return blocks;
}

function sumDays(list: DayUptime[][]): DayUptime[] {
  const out = (list[0] ?? []).map((d) => ({ day: d.day, total: 0, ok: 0 }));
  for (const days of list) {
    days.forEach((d, i) => {
      if (out[i]) {
        out[i].total += d.total;
        out[i].ok += d.ok;
      }
    });
  }
  return out;
}

function monitorState(state: string) {
  return state === "down" ? "down" : state === "up" ? "up" : "pending";
}

function ServiceRow({
  monitor: m,
  n,
  mode,
  nested,
}: {
  monitor: PublicMonitor;
  n: number;
  mode: BarMode;
  nested?: boolean;
}) {
  const md = m.days.slice(-n);
  return (
    <div className={`svc sp-service ${nested ? "nested" : ""}`} data-state={m.state}>
      <div className="svc-line">
        <div className="svc-name">
          <StatusIcon state={monitorState(m.state)} />
          <span className="ellipsis">{m.name}</span>
          {m.state === "down" && <span className="svc-flag">{t("故障")}</span>}
        </div>
        <span className="svc-pct">
          {mode === "recent" ? t("24 小时 {0}", pctText(uptime24h([m]))) : t("{0} 可用", pctText(ratio(md)))}
        </span>
      </div>
      {mode === "recent" ? <CheckBars lists={[m.checks ?? []]} /> : <UptimeBars days={md} compact />}
    </div>
  );
}

function ServiceGroup({
  name,
  monitors,
  n,
  mode,
}: {
  name: string;
  monitors: PublicMonitor[];
  n: number;
  mode: BarMode;
}) {
  const [open, setOpen] = useState(false);
  const days = sumDays(monitors.map((m) => m.days.slice(-n)));
  const down = monitors.filter((m) => m.state === "down").length;
  const state = down > 0 ? "down" : monitors.every((m) => m.state === "up") ? "up" : "pending";
  return (
    <div className={`svc-group ${open ? "open" : ""}`} data-state={state}>
      <div className="svc sp-service">
        <div className="svc-line">
          <div className="svc-name">
            <StatusIcon state={state} />
            <span className="ellipsis">{name}</span>
            <button type="button" className="svc-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
              {t("{0} 项服务", monitors.length)}
              <ChevronRight size={13} />
            </button>
            {down > 0 && <span className="svc-flag">{t("{0} 项故障", down)}</span>}
          </div>
          <span className="svc-pct">
            {mode === "recent" ? t("24 小时 {0}", pctText(uptime24h(monitors))) : t("{0} 可用", pctText(ratio(days)))}
          </span>
        </div>
        {mode === "recent" ? (
          <CheckBars lists={monitors.map((m) => m.checks ?? [])} />
        ) : (
          <UptimeBars days={days} compact />
        )}
      </div>
      {open && (
        <div className="svc-children">
          {monitors.map((m) => (
            <ServiceRow key={m.name} monitor={m} n={n} mode={mode} nested />
          ))}
        </div>
      )}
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
    preview
      ? null
      : slug
        ? `/api/public/status/${encodeURIComponent(slug)}?${zoneQuery()}`
        : `/api/public/status?${zoneQuery()}`,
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

  // polls at the group's interval while the tab is visible, and at once
  // when the visitor comes back to it
  const reload = status.reload;
  const refreshMs = resolved.refreshS * 1000;
  useEffect(() => {
    if (preview) {
      return;
    }
    const tick = () => {
      if (document.visibilityState === "visible") {
        void reload();
      }
    };
    const timer = window.setInterval(tick, refreshMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [preview, reload, refreshMs]);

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
    document.title = theme.title || (group ? t("{0} · 状态", group.name) : t("服务状态"));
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
              <h2>{t("状态页不存在")}</h2>
              <div className="meta">
                <span>{t("链接可能已失效，或该分组未公开")}</span>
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

  let headline = t("加载中…");
  if (s && problems === 0) {
    headline = t("所有系统运行正常");
  } else if (s) {
    const parts: string[] = [];
    if (downMonitors > 0) {
      parts.push(t("{0} 个服务故障", downMonitors));
    }
    if (offlineAgents > 0) {
      parts.push(t("{0} 个节点离线", offlineAgents));
    }
    headline = parts.join(t("，"));
  }

  const nodeGroups = new Map<string, NonNullable<typeof s>["agents"]>();
  for (const a of s?.agents ?? []) {
    const key = a.group || t("节点");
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
            <span>{t("{0} 天可用率 {1}", n, pctText(ratio(days)))}</span>
            {s && <span>{t("更新于 {0}", clock(s.server_time))}</span>}
          </div>
        </div>
      </div>
    ),
    uptime: days.length > 0 && (
      <>
        <div className="section-head">
          <div className="section-title">
            {t("总体可用率")}
            <span className="muted">{n}d</span>
          </div>
          <span className="mono muted">{pctText(ratio(days))}</span>
        </div>
        <UptimeBars days={days} />
        <div className="uptime-axis">
          <span>{shortDate(days[0].day)}</span>
          <span>{shortDate(days[Math.floor(days.length / 2)].day)}</span>
          <span>{t("今天")}</span>
        </div>
      </>
    ),
    services: s && s.monitors.length > 0 && (
      <>
        <div className="section-head">
          <div className="section-title">
            {t("服务")}
            <span className="muted">{s.monitors.length}</span>
          </div>
          {resolved.barMode === "recent" ? (
            <span className="mono muted small">{t("最近 {0} 次检查", checkSlots)}</span>
          ) : (
            days.length > 0 && <span className="mono muted small">{t("{0} – 今天", shortDate(days[0].day))}</span>
          )}
        </div>
        <div className="svc-list">
          {serviceBlocks(s).map((b) =>
            b.kind === "group" ? (
              <ServiceGroup key={`g-${b.name}`} name={b.name} monitors={b.monitors} n={n} mode={resolved.barMode} />
            ) : (
              <ServiceRow key={`m-${b.monitor.name}`} monitor={b.monitor} n={n} mode={resolved.barMode} />
            ),
          )}
        </div>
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
                        {a.online ? `CPU ${a.cpu.toFixed(0)}% · ↓ ${rate(a.net_in)}` : t("离线")}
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
                  <div className={`svc-state ${a.online ? "" : "bad"}`}>{a.online ? t("在线") : t("离线")}</div>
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
          {t("当前页面不在沙箱中（开发服务器），自定义 HTML 和 JavaScript 不会运行；通过 acserver 访问时会正常生效。")}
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
                aria-label={t("切换浅色或深色")}
              >
                {mode === "dark" ? <Sun size={14} /> : <Moon size={14} />}
              </button>
            )}
            {!fixed && !theme.hide_console && (
              <a className="btn btn-ghost btn-sm" href="/">
                {t("控制台")}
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
          <span
            className={status.error && s ? "sp-stale" : undefined}
            title={t("每 {0} 自动刷新", refreshLabel(resolved.refreshS))}
          >
            {theme.footer && !theme.hide_powered ? "Powered by ACAgent · " : ""}
            {status.error && s
              ? t("更新失败，上次更新于 {0}", clock(s.server_time))
              : t("最后更新于 {0}", s ? clock(s.server_time) : "-")}
          </span>
        </footer>
      </main>
    </div>
  );
}
