import { Wifi, WifiOff } from "lucide-react";
import { useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { api } from "../../api/client";
import type { Overview } from "../../api/types";
import { useLive } from "../../hooks/useLive";
import { Badge } from "../ui/Badge";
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
  const [firing, setFiring] = useState(0);
  const section = location.pathname.split("/")[1] ?? "";

  useEffect(() => {
    api
      .get<Overview>("/api/overview")
      .then((o) => setFiring(o.alerts_firing))
      .catch(() => undefined);
  }, [live.alertTick, location.pathname]);

  return (
    <div className="shell">
      <Sidebar firing={firing} />
      <div className="main">
        <header className="topbar">
          <span>ACAgent</span>
          <span className="muted">/</span>
          <span className="crumb">{titles[section] ?? ""}</span>
          <div className="spacer" />
          {live.connected ? (
            <Badge tone="green">
              <Wifi size={13} /> 实时连接
            </Badge>
          ) : (
            <Badge tone="amber">
              <WifiOff size={13} /> 正在重连
            </Badge>
          )}
        </header>
        <Outlet />
      </div>
    </div>
  );
}
