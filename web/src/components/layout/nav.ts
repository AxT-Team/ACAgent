import { Activity, BellRing, Boxes, FolderSearch, LayoutGrid, ScanEye, Send, Server, Settings } from "lucide-react";

export interface NavEntry {
  to: string;
  label: string;
  icon: typeof LayoutGrid;
  end?: boolean;
}

export const navGroups: { label: string; items: NavEntry[] }[] = [
  {
    label: "Workspace",
    items: [
      { to: "/", label: "概览", icon: LayoutGrid, end: true },
      { to: "/hosts", label: "主机", icon: Server },
      { to: "/monitors", label: "可用性监控", icon: Activity },
      { to: "/files", label: "文件监控", icon: FolderSearch },
      { to: "/processes", label: "进程监控", icon: ScanEye },
    ],
  },
  {
    label: "Alerting",
    items: [
      { to: "/alerts", label: "告警中心", icon: BellRing },
      { to: "/channels", label: "通知渠道", icon: Send },
    ],
  },
  {
    label: "System",
    items: [
      { to: "/groups", label: "分组", icon: Boxes },
      { to: "/settings", label: "设置", icon: Settings },
    ],
  },
];

export const navItems = navGroups.flatMap((g) => g.items);
