import { ExternalLink, LogOut, Search } from "lucide-react";
import { NavLink } from "react-router-dom";
import { useAuth } from "../../hooks/useAuth";
import { Kbd } from "../ui/Kbd";
import { Logo } from "../ui/Logo";
import { openCommandMenu } from "./CommandMenu";
import { navGroups } from "./nav";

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
      <div className="sb-brand">
        <Logo />
        <span className="env">Console</span>
      </div>

      <button type="button" className="sb-search" onClick={openCommandMenu}>
        <Search size={14} />
        <span>搜索或跳转</span>
        <Kbd>Ctrl</Kbd>
        <Kbd>K</Kbd>
      </button>

      {navGroups.map((g) => (
        <nav className="nav-group" key={g.label}>
          <div className="nav-label">{g.label}</div>
          {g.items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}
            >
              <item.icon size={15} strokeWidth={1.75} />
              {item.label}
              {item.to === "/alerts" && firing > 0 && <span className="nav-count hot">{firing}</span>}
              {counts[item.to] !== undefined && <span className="nav-count">{counts[item.to]}</span>}
            </NavLink>
          ))}
        </nav>
      ))}

      <nav className="nav-group">
        <div className="nav-label">Public</div>
        <a className="nav-item" href="/status" target="_blank" rel="noreferrer">
          <ExternalLink size={15} strokeWidth={1.75} />
          公开状态页
        </a>
      </nav>

      <div className="sb-foot">
        <div className="avatar">{user?.username.slice(0, 1).toUpperCase()}</div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="ellipsis" style={{ fontWeight: 500 }}>
            {user?.username}
          </div>
          <div className="small muted">管理员</div>
        </div>
        <button type="button" className="btn btn-ghost btn-icon btn-sm" title="退出登录" onClick={() => void logout()}>
          <LogOut size={14} />
        </button>
      </div>
    </aside>
  );
}
