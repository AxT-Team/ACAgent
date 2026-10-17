import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { api } from "../../api/client";
import type { Overview } from "../../api/types";
import { useLive } from "../../hooks/useLive";
import { CommandMenu } from "./CommandMenu";
import { Sidebar } from "./Sidebar";
import { navItems } from "./nav";

function crumbsFor(pathname: string): string[] {
  const parts = pathname.split("/").filter(Boolean);
  const section = navItems.find((n) => n.to === `/${parts[0] ?? ""}`);
  const out = [section?.label ?? "概览"];
  if (parts[0] === "hosts" && parts[1]) {
    out.push("详情");
  }
  return out;
}

export function Layout() {
  const live = useLive();
  const location = useLocation();
  const [overview, setOverview] = useState<Overview | null>(null);
  const crumbs = crumbsFor(location.pathname);

  useEffect(() => {
    api
      .get<Overview>("/api/overview")
      .then(setOverview)
      .catch(() => undefined);
  }, [live.alertTick, location.pathname]);

  return (
    <div className="shell">
      <Sidebar
        firing={overview?.alerts_firing ?? 0}
        hosts={overview?.agents_total ?? 0}
        monitors={overview?.monitors_total ?? 0}
      />
      <div className="main">
        <header className="topbar">
          <nav className="crumbs">
            <span>AxT</span>
            {crumbs.map((c, i) => (
              <span key={c} className="row" style={{ gap: 8 }}>
                <span className="sep">/</span>
                <span className={i === crumbs.length - 1 ? "current" : ""}>{c}</span>
              </span>
            ))}
          </nav>
          <div className="spacer" />
          <span className="live" title={live.connected ? "实时数据已连接" : "正在重连实时数据"}>
            <span
              className={`dot ${live.connected ? "pulse" : ""}`}
              style={{ color: live.connected ? "var(--green)" : "var(--amber)" }}
            />
            {live.connected ? "Live" : "Reconnecting"}
          </span>
          <a className="btn btn-ghost btn-sm" href="/status" target="_blank" rel="noreferrer">
            状态页
            <ExternalLink size={12} />
          </a>
        </header>
        <Outlet />
      </div>
      <CommandMenu />
    </div>
  );
}
