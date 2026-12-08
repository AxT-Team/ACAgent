import { BellRing, Eye, Menu, Search } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { api, ApiError } from "../../api/client";
import type { Overview, Plugin } from "../../api/types";
import { useAuth } from "../../hooks/useAuth";
import { useLive } from "../../hooks/useLive";
import { NARROW, useMediaQuery, useScrollLock } from "../../hooks/useMediaQuery";
import { useToast } from "../feedback/Toast";
import { CommandMenu, openCommandMenu } from "./CommandMenu";
import { usePlugins } from "../../hooks/usePlugins";
import { navItems } from "./nav";
import { Sidebar } from "./Sidebar";
import { t } from "../../i18n";

const COLLAPSE_KEY = "acagent.sidebar.collapsed";

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return (
    !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)
  );
}

function pageTitle(pathname: string, plugins: Plugin[]): string {
  const item = navItems(plugins).find((n) =>
    n.end ? pathname === n.to : pathname === n.to || pathname.startsWith(`${n.to}/`),
  );
  return item?.label ?? "ACAgent";
}

export function Layout() {
  const live = useLive();
  const location = useLocation();
  const toast = useToast();
  const { isAdmin } = useAuth();
  const { plugins } = usePlugins();
  const narrow = useMediaQuery(NARROW);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === "1");
  const [drawer, setDrawer] = useState(false);
  const drawerOpen = narrow && drawer;
  useScrollLock(drawerOpen);

  const toggle = useCallback(() => {
    setCollapsed((c) => {
      localStorage.setItem(COLLAPSE_KEY, c ? "0" : "1");
      return !c;
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "[" && !e.ctrlKey && !e.metaKey && !e.altKey && !isTyping(e.target)) {
        e.preventDefault();
        toggle();
      }
      if (e.key === "Escape") {
        setDrawer(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  // close the drawer after navigating, and start each page at the top
  useEffect(() => {
    setDrawer(false);
    if (narrow) {
      window.scrollTo(0, 0);
    }
  }, [location.pathname, narrow]);

  // actions that call the API without their own error handling (toggles,
  // deletes) report failures here instead of failing silently
  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent) => {
      if (e.reason instanceof ApiError) {
        e.preventDefault();
        toast(e.reason.message, "error");
      }
    };
    window.addEventListener("unhandledrejection", onRejection);
    return () => window.removeEventListener("unhandledrejection", onRejection);
  }, [toast]);

  useEffect(() => {
    api
      .get<Overview>("/api/overview")
      .then(setOverview)
      .catch(() => undefined);
  }, [live.alertTick, location.pathname]);

  const firing = overview?.alerts_firing ?? 0;
  const problems = firing + (overview?.files_breach ?? 0) + (overview?.process_alerts ?? 0);

  return (
    <div className={`shell ${isAdmin ? "" : "readonly"}`}>
      <Sidebar
        collapsed={collapsed && !narrow}
        onToggle={toggle}
        drawer={narrow}
        open={drawerOpen}
        onClose={() => setDrawer(false)}
        firing={firing}
        hosts={overview?.agents_total ?? 0}
        monitors={overview?.monitors_total ?? 0}
        fileBreaches={overview?.files_breach ?? 0}
        processAlerts={overview?.process_alerts ?? 0}
      />
      {drawerOpen && <div className="sb-scrim" onClick={() => setDrawer(false)} aria-hidden />}
      <main className="main">
        <header className="mbar">
          <button type="button" className="mbar-btn" onClick={() => setDrawer(true)} aria-label={t("打开导航")}>
            <Menu size={19} />
            {problems > 0 && <i className="nav-dot" />}
          </button>
          <span className="mbar-title">{pageTitle(location.pathname, plugins)}</span>
          {firing > 0 && (
            <Link to="/alerts" className="mbar-alert" aria-label={t("{0} 条告警", firing)}>
              <BellRing size={14} />
              {firing}
            </Link>
          )}
          <button type="button" className="mbar-btn" onClick={openCommandMenu} aria-label={t("搜索")}>
            <Search size={18} />
          </button>
        </header>
        {!isAdmin && (
          <div className="readonly-bar">
            <Eye size={14} />
            <span>{t("只读账户：可以查看全部数据，新建、修改和删除需要管理员权限。")}</span>
          </div>
        )}
        <Outlet />
      </main>
      <CommandMenu />
    </div>
  );
}
