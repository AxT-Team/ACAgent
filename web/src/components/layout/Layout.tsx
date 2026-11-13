import { Eye } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { api, ApiError } from "../../api/client";
import type { Overview } from "../../api/types";
import { useAuth } from "../../hooks/useAuth";
import { useLive } from "../../hooks/useLive";
import { useToast } from "../feedback/Toast";
import { CommandMenu } from "./CommandMenu";
import { Sidebar } from "./Sidebar";

const COLLAPSE_KEY = "acagent.sidebar.collapsed";

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return (
    !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)
  );
}

export function Layout() {
  const live = useLive();
  const location = useLocation();
  const toast = useToast();
  const { isAdmin } = useAuth();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === "1");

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
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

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

  return (
    <div className={`shell ${isAdmin ? "" : "readonly"}`}>
      <Sidebar
        collapsed={collapsed}
        onToggle={toggle}
        firing={overview?.alerts_firing ?? 0}
        hosts={overview?.agents_total ?? 0}
        monitors={overview?.monitors_total ?? 0}
        fileBreaches={overview?.files_breach ?? 0}
        processAlerts={overview?.process_alerts ?? 0}
      />
      <main className="main">
        {!isAdmin && (
          <div className="readonly-bar">
            <Eye size={14} />
            <span>只读账户：可以查看全部数据，新建、修改和删除需要管理员权限。</span>
          </div>
        )}
        <Outlet />
      </main>
      <CommandMenu />
    </div>
  );
}
