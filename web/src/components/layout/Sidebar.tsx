import { LogOut, Moon, PanelLeftClose, PanelLeftOpen, Search, Sun, X } from "lucide-react";
import { NavLink } from "react-router-dom";
import { roleMeta, useAuth } from "../../hooks/useAuth";
import { usePlugins } from "../../hooks/usePlugins";
import { setTheme, useTheme } from "../../lib/theme";
import { Kbd } from "../ui/Kbd";
import { LogoMark } from "../ui/Logo";
import { openCommandMenu } from "./CommandMenu";
import { navGroups, pluginPath } from "./nav";
import { t } from "../../i18n";

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  // on narrow screens the sidebar is an off-canvas drawer
  drawer: boolean;
  open: boolean;
  onClose: () => void;
  firing: number;
  hosts: number;
  monitors: number;
  fileBreaches: number;
  processAlerts: number;
}

export function Sidebar({
  collapsed,
  onToggle,
  drawer,
  open,
  onClose,
  firing,
  hosts,
  monitors,
  fileBreaches,
  processAlerts,
}: SidebarProps) {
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
  const { plugins } = usePlugins();
  // hosts waiting for the local trust command, or failing
  for (const p of plugins) {
    hot[pluginPath(p)] = p.enabled ? p.targets.filter((t) => t.state === "untrusted" || t.state === "error").length : 0;
  }
  const tip = (label: string) => (collapsed ? { "data-tip": label, "data-tip-side": "right" } : {});
  const nextTheme = theme === "dark" ? "light" : "dark";

  return (
    <aside
      className={`sidebar ${collapsed ? "collapsed" : ""} ${drawer ? "drawer" : ""} ${open ? "open" : ""}`}
      inert={drawer && !open}
      aria-label={t("导航")}
    >
      <div className="sb-brand">
        <span className="sb-logo sb-text">
          <LogoMark size={16} />
          <span className="sb-title">ACAgent</span>
        </span>
        {collapsed && !drawer ? (
          // the rail shows the mark; hovering it reveals the expand control
          <button
            type="button"
            className="sb-icon-btn sb-rail-logo"
            onClick={onToggle}
            data-tip={t("展开侧边栏  [")}
            data-tip-side="right"
            aria-label={t("展开侧边栏")}
          >
            <LogoMark size={16} />
            <PanelLeftOpen size={16} className="sb-rail-open" />
          </button>
        ) : drawer ? (
          <button type="button" className="sb-icon-btn" onClick={onClose} aria-label={t("关闭导航")}>
            <X size={17} />
          </button>
        ) : (
          <button
            type="button"
            className="sb-icon-btn"
            onClick={onToggle}
            data-tip={t("收起侧边栏  [")}
            data-tip-side="bottom"
            aria-label={t("收起侧边栏")}
          >
            <PanelLeftClose size={16} />
          </button>
        )}
      </div>

      <button
        type="button"
        className="sb-search"
        onClick={() => {
          onClose();
          openCommandMenu();
        }}
        {...tip(t("搜索 Ctrl K"))}
      >
        <Search size={15} />
        <span className="sb-text">{t("搜索或跳转")}</span>
        <span className="sb-text sb-kbd">
          <Kbd>Ctrl</Kbd>
          <Kbd>K</Kbd>
        </span>
      </button>

      <div className="sb-nav">
        {navGroups(plugins).map((g) => (
          <nav className="nav-group" key={g.label}>
            <div className="nav-label">{g.label}</div>
            {g.items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}
                onClick={drawer ? onClose : undefined}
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
      </div>

      <div className="sb-foot">
        <div className="sb-user sb-text">
          <div className="ellipsis">{user?.username}</div>
          <div className="small muted">{user ? roleMeta[user.role]?.label : ""}</div>
        </div>
        <button
          type="button"
          className="sb-icon-btn"
          onClick={() => setTheme(nextTheme)}
          data-tip={nextTheme === "light" ? t("切换到亮色") : t("切换到暗色")}
          data-tip-side={collapsed ? "right" : undefined}
          aria-label={t("切换主题")}
        >
          {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
        </button>
        <button
          type="button"
          className="sb-icon-btn"
          onClick={() => void logout()}
          data-tip={t("退出登录")}
          data-tip-side={collapsed ? "right" : undefined}
          aria-label={t("退出登录")}
        >
          <LogOut size={15} />
        </button>
      </div>
    </aside>
  );
}
