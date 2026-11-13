import { LogOut, Moon, PanelLeftClose, PanelLeftOpen, Search, Sun } from "lucide-react";
import { NavLink } from "react-router-dom";
import { roleMeta, useAuth } from "../../hooks/useAuth";
import { setTheme, useTheme } from "../../lib/theme";
import { Kbd } from "../ui/Kbd";
import { openCommandMenu } from "./CommandMenu";
import { navGroups } from "./nav";

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  firing: number;
  hosts: number;
  monitors: number;
  fileBreaches: number;
  processAlerts: number;
}

export function Sidebar({ collapsed, onToggle, firing, hosts, monitors, fileBreaches, processAlerts }: SidebarProps) {
  const { user, logout } = useAuth();
  const theme = useTheme();
  const counts: Record<string, number> = {
    "/hosts": hosts,
    "/monitors": monitors,
  };
  // problems that need attention, shown in red
  const hot: Record<string, number> = {
    "/alerts": firing,
    "/files": fileBreaches,
    "/processes": processAlerts,
  };
  const tip = (label: string) => (collapsed ? { "data-tip": label, "data-tip-side": "right" } : {});
  const nextTheme = theme === "dark" ? "light" : "dark";

  return (
    <aside className={`sidebar ${collapsed ? "collapsed" : ""}`}>
      <div className="sb-brand">
        <span className="sb-title sb-text">ACAgent</span>
        <button
          type="button"
          className="sb-icon-btn"
          onClick={onToggle}
          data-tip={collapsed ? "展开侧边栏  [" : "收起侧边栏  ["}
          data-tip-side={collapsed ? "right" : "bottom"}
          aria-label={collapsed ? "展开侧边栏" : "收起侧边栏"}
        >
          {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
        </button>
      </div>

      <button type="button" className="sb-search" onClick={openCommandMenu} {...tip("搜索 Ctrl K")}>
        <Search size={15} />
        <span className="sb-text">搜索或跳转</span>
        <span className="sb-text sb-kbd">
          <Kbd>Ctrl</Kbd>
          <Kbd>K</Kbd>
        </span>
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
              {...tip(item.label)}
            >
              <span className="nav-icon">
                <item.icon size={17} strokeWidth={1.75} />
                {collapsed && (hot[item.to] ?? 0) > 0 && <i className="nav-dot" />}
              </span>
              <span className="sb-text">{item.label}</span>
              {(hot[item.to] ?? 0) > 0 && <span className="nav-count hot sb-text">{hot[item.to]}</span>}
              {counts[item.to] !== undefined && <span className="nav-count sb-text">{counts[item.to]}</span>}
            </NavLink>
          ))}
        </nav>
      ))}

      <div className="sb-foot">
        <div className="sb-user sb-text">
          <div className="ellipsis">{user?.username}</div>
          <div className="small muted">{user ? roleMeta[user.role]?.label : ""}</div>
        </div>
        <button
          type="button"
          className="sb-icon-btn"
          onClick={() => setTheme(nextTheme)}
          data-tip={nextTheme === "light" ? "切换到亮色" : "切换到暗色"}
          data-tip-side={collapsed ? "right" : undefined}
          aria-label="切换主题"
        >
          {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
        </button>
        <button
          type="button"
          className="sb-icon-btn"
          onClick={() => void logout()}
          data-tip="退出登录"
          data-tip-side={collapsed ? "right" : undefined}
          aria-label="退出登录"
        >
          <LogOut size={15} />
        </button>
      </div>
    </aside>
  );
}
