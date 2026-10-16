import { useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { api } from "../../api/client";
import type { Overview } from "../../api/types";
import { useLive } from "../../hooks/useLive";
import { Sidebar } from "./Sidebar";

const titles: Record<string, string> = {
  "": "概览",
  hosts: "主机",
  monitors: "可用性监控",
  alerts: "告警中心",
  channels: "通知渠道",
};

export function Layout() {
  const live = useLive();
  const location = useLocation();
  const [overview, setOverview] = useState<Overview | null>(null);
  const section = location.pathname.split("/")[1] ?? "";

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
          <span>ACAgent</span>
          <span>/</span>
          <span className="crumb">{titles[section] ?? ""}</span>
          <div className="spacer" />
          <span className="live">
            <span
              className={`dot ${live.connected ? "pulse" : ""}`}
              style={{
                background: live.connected ? "var(--green)" : "var(--amber)",
              }}
            />
            {live.connected ? "Live" : "Reconnecting"}
          </span>
        </header>
        <Outlet />
      </div>
    </div>
  );
}
