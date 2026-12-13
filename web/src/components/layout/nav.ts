import {
  Activity,
  BellRing,
  Boxes,
  FolderSearch,
  LayoutGrid,
  ScanEye,
  Send,
  Server,
  Settings,
  Store,
} from "lucide-react";
import { pluginIcon } from "../ui/PluginIcon";
import type { Plugin } from "../../api/types";
import { t } from "../../i18n";

export interface NavEntry {
  to: string;
  label: string;
  icon: typeof LayoutGrid;
  end?: boolean;
}

export interface NavGroup {
  label: string;
  items: NavEntry[];
}

const groups: NavGroup[] = [
  {
    label: "Workspace",
    items: [
      { to: "/", label: t("概览"), icon: LayoutGrid, end: true },
      { to: "/hosts", label: t("主机"), icon: Server },
      { to: "/monitors", label: t("可用性监控"), icon: Activity },
      { to: "/files", label: t("文件监控"), icon: FolderSearch },
      { to: "/processes", label: t("进程监控"), icon: ScanEye },
    ],
  },
  {
    label: "Alerting",
    items: [
      { to: "/alerts", label: t("告警中心"), icon: BellRing },
      { to: "/channels", label: t("通知渠道"), icon: Send },
    ],
  },
  {
    label: "System",
    items: [
      { to: "/groups", label: t("分组&状态页"), icon: Boxes },
      { to: "/settings", label: t("设置"), icon: Settings },
    ],
  },
];

export const pluginPath = (p: Pick<Plugin, "name">) => `/plugins/${p.name}`;

// navGroups adds the Plugins group: the store, then one page per installed
// plugin.
export function navGroups(plugins: Plugin[]): NavGroup[] {
  const pluginGroup: NavGroup = {
    label: "Plugins",
    items: [
      { to: "/plugins", label: t("插件商店"), icon: Store, end: true },
      ...plugins.map((p) => ({ to: pluginPath(p), label: p.title, icon: pluginIcon(p.icon) })),
    ],
  };
  return [groups[0], pluginGroup, ...groups.slice(1)];
}

export const navItems = (plugins: Plugin[]) => navGroups(plugins).flatMap((g) => g.items);
