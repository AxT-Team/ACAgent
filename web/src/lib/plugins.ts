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
