import { Activity, BellRing, ExternalLink, Gauge, LogOut, Send, Server } from "lucide-react";
import { NavLink } from "react-router-dom";
import { useAuth } from "../../hooks/useAuth";

const groups = [
  {
    label: "总览",
    items: [{ to: "/", label: "概览", icon: Gauge, end: true }],
  },
  {
    label: "基础设施",
    items: [
      { to: "/hosts", label: "主机", icon: Server },
      { to: "/monitors", label: "可用性监控", icon: Activity },
    ],
  },
  {
    label: "告警",
    items: [
      { to: "/alerts", label: "告警中心", icon: BellRing },
      { to: "/channels", label: "通知渠道", icon: Send },
    ],
  },
];

export function Sidebar({ firing }: { firing: number }) {
  const { user, logout } = useAuth();
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-logo">A</div>
        <div>
          <div className="brand-name">ACAgent</div>
          <div className="brand-sub">探针 · 可用性监控</div>
        </div>
      </div>

      {groups.map((g) => (
        <nav className="nav-group" key={g.label}>
          <div className="nav-label">{g.label}</div>
          {g.items.map((item) => (
            <NavLink key={item.to} to={item.to} end={"end" in item} className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}>
              <item.icon size={17} />
              {item.label}
              {item.to === "/alerts" && firing > 0 && <span className="count">{firing}</span>}
            </NavLink>
          ))}
        </nav>
      ))}

      <nav className="nav-group">
        <div className="nav-label">其他</div>
        <a className="nav-item" href="/status" target="_blank" rel="noreferrer">
          <ExternalLink size={17} />
          公开状态页
        </a>
      </nav>

      <div className="sidebar-foot">
        <div className="avatar">{user?.username.slice(0, 1).toUpperCase()}</div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="ellipsis">{user?.username}</div>
          <div className="small muted">管理员</div>
        </div>
        <button className="btn btn-ghost btn-icon" title="退出登录" onClick={() => void logout()}>
          <LogOut size={16} />
        </button>
      </div>
    </aside>
  );
}
