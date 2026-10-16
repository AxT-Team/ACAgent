import { Activity, BellRing, LayoutGrid, Send, Server } from "lucide-react";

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

export const navItems = navGroups.flatMap((g) => g.items);
