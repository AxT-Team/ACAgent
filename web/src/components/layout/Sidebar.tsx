import { Activity, BellRing, ExternalLink, LayoutGrid, LogOut, Send, Server } from "lucide-react";
import { NavLink } from "react-router-dom";
import { useAuth } from "../../hooks/useAuth";

interface NavEntry {
  to: string;
  label: string;
  icon: typeof LayoutGrid;
  end?: boolean;
}

const groups: { label: string; items: NavEntry[] }[] = [
  {
    label: "Workspace",
    items: [
      { to: "/", label: "概览", icon: LayoutGrid, end: true },
      { to: "/hosts", label: "主机", icon: Server },
      { to: "/monitors", label: "可用性监控", icon: Activity },
    ],
  },
  {
    label: "Alerting",
    items: [
      { to: "/alerts", label: "告警中心", icon: BellRing },
      { to: "/channels", label: "通知渠道", icon: Send },
    ],
  },
];

interface SidebarProps {
  firing: number;
  hosts: number;
  monitors: number;
}

export function Sidebar({ firing, hosts, monitors }: SidebarProps) {
  const { user, logout } = useAuth();
  const counts: Record<string, number> = {
    "/hosts": hosts,
    "/monitors": monitors,
  };

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-logo">
          ACAgent<span className="dot-accent">.</span>
        </div>
        <span className="tag">Console</span>
      </div>

      <div className="workspace">
        <div className="workspace-logo">A</div>
        <div style={{ minWidth: 0 }}>
          <div className="workspace-name ellipsis">AxT Infrastructure</div>
          <div className="workspace-sub">
            {hosts} hosts · {monitors} checks
          </div>
        </div>
      </div>

      {groups.map((g) => (
        <nav className="nav-group" key={g.label}>
          <div className="nav-label">{g.label}</div>
          {g.items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}
            >
              <item.icon size={16} strokeWidth={1.75} />
              {item.label}
              {item.to === "/alerts" && firing > 0 && <span className="count">{firing}</span>}
              {counts[item.to] !== undefined && <span className="count muted">{counts[item.to]}</span>}
            </NavLink>
          ))}
        </nav>
      ))}

      <nav className="nav-group">
        <div className="nav-label">Public</div>
        <a className="nav-item" href="/status" target="_blank" rel="noreferrer">
          <ExternalLink size={16} strokeWidth={1.75} />
          公开状态页
        </a>
      </nav>

      <div className="sidebar-foot">
        <div className="avatar">{user?.username.slice(0, 1).toUpperCase()}</div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="ellipsis">{user?.username}</div>
          <div className="workspace-sub">Owner</div>
        </div>
        <button className="btn btn-ghost btn-icon" title="退出登录" onClick={() => void logout()}>
          <LogOut size={15} />
        </button>
      </div>
    </aside>
  );
}
