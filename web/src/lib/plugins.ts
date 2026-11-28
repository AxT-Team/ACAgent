import type { Tone } from "../components/ui/Badge";
import type { PluginHostState, PluginTarget } from "../api/types";

export const pluginRisk =
  "插件是第三方程序，ACAgent 官方不审核、不担保。信任后它会在主机上以 Agent 服务的权限运行，没有额外的沙箱：能读取 Agent 能读取的内容、访问网络，并把数据发回面板。只安装你了解来源并愿意承担风险的插件。";

export const pluginsSnippet = `plugins:
  enabled: true`;

export const trustCommand = (id: string) => `sudo acagent plugin trust ${id}`;

export const hostStateLabel: Record<PluginHostState, string> = {
  pending: "等待主机响应",
  disabled: "主机未开启插件",
  rejected: "主机拒绝",
  downloading: "下载中",
  untrusted: "待信任",
  running: "运行中",
  error: "出错",
};

export const hostStateTone: Record<PluginHostState, Tone> = {
  pending: "gray",
  disabled: "gray",
  rejected: "red",
  downloading: "blue",
  untrusted: "amber",
  running: "green",
  error: "red",
};

// targetState folds "offline" and "config off" into what the host reported.
export function targetState(t: PluginTarget): PluginHostState {
  if (!t.plugins_enabled && (t.state === "pending" || t.state === "disabled")) {
    return "disabled";
  }
  return t.state;
}

export const shortId = (id: string) => id.slice(0, 12);

export const permissionLabel: Record<string, string> = {
  hosts: "主机列表、主机信息和当前状态",
  metrics: "主机的历史指标",
  monitors: "可用性监控及其结果",
  alerts: "告警规则和告警记录",
  files: "文件监控及其结果",
  processes: "进程列表和进程事件",
  groups: "分组",
};

// What each permission lets a plugin page read, as GET requests the console
// makes for it. Nothing else is reachable: no writes, and no users, keys,
// channels, settings or plugin management.
const permissionPaths: Record<string, RegExp[]> = {
  hosts: [/^\/api\/agents$/, /^\/api\/agents\/[^/]+$/, /^\/api\/overview$/],
  metrics: [/^\/api\/agents\/[^/]+\/metrics$/],
  monitors: [/^\/api\/monitors$/, /^\/api\/monitors\/[^/]+\/(results|latency)$/],
  alerts: [/^\/api\/alerts$/, /^\/api\/alert-rules$/],
  files: [/^\/api\/files$/, /^\/api\/files\/[^/]+\/results$/],
  processes: [/^\/api\/processes\/(hosts|events|whitelist)$/, /^\/api\/processes\/hosts\/[^/]+$/],
  groups: [/^\/api\/groups$/],
};

// bridgePath returns the request path a plugin page may read with the given
// permissions, or null when it may not.
export function bridgePath(permissions: string[], raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.startsWith("/api/") || raw.length > 512) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(raw, window.location.origin);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin) {
    return null;
  }
  const allowed = permissions.some((p) => permissionPaths[p]?.some((re) => re.test(url.pathname)));
  return allowed ? url.pathname + url.search : null;
}
