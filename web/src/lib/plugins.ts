import type { Tone } from "../components/ui/Badge";
import type { PluginHostState, PluginTarget } from "../api/types";
import { t } from "../i18n";

export const pluginRisk = t(
  "插件是第三方程序，ACAgent 官方不审核、不担保。信任后它会在主机上以 Agent 服务的权限运行，没有额外的沙箱：能读取 Agent 能读取的内容、访问网络，并把数据发回面板。插件自带的页面可以读取面板里的监控数据（不含凭据、API Key 和用户，也不能修改任何东西）并联网，读到的数据可以被发到外部。只安装你了解来源并愿意承担风险的插件。",
);

// Official plugins are the packages AxT-Team publishes in its store
// repository. The author field is written by the package itself, so only the
// download location counts.
const officialPackage = [
  /^raw\.githubusercontent\.com\/axt-team\/acagent-plugins-store\/[^/]+\/packages\/[^/]+\.zip$/,
  /^cdn\.jsdelivr\.net\/gh\/axt-team\/acagent-plugins-store@[^/]+\/packages\/[^/]+\.zip$/,
  /^axt-team\.github\.io\/acagent-plugins-store\/packages\/[^/]+\.zip$/,
];

export function isOfficial(source: string): boolean {
  try {
    const u = new URL(source);
    return u.protocol === "https:" && officialPackage.some((re) => re.test((u.host + u.pathname).toLowerCase()));
  } catch {
    return false;
  }
}

export const pluginsSnippet = `plugins:
  enabled: true`;

export const trustCommand = (id: string) => `sudo acagent plugin trust ${id}`;

export const hostStateLabel: Record<PluginHostState, string> = {
  pending: t("等待主机响应"),
  disabled: t("主机未开启插件"),
  rejected: t("主机拒绝"),
  downloading: t("下载中"),
  untrusted: t("待信任"),
  running: t("运行中"),
  error: t("出错"),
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

// What a plugin page may read through the console: GET requests to the
// monitoring data. Users, API keys, notification channels (they hold
// credentials), sessions and other plugins are not on the list, and nothing
// but GET is ever sent. Path segments are plain characters only, so a path
// cannot be dressed up (%-encoding, "//", "..") to reach another route.
const readable =
  /^\/api\/(overview|agents|monitors|files|processes|alert-rules|alerts|groups|status-theme|channel-types)(\/[A-Za-z0-9._~-]+)*$/;

// bridgePath returns the request path the page of plugin id may read, or
// null when it may not.
export function bridgePath(id: string, raw: unknown): string | null {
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
  const ok = readable.test(url.pathname) || url.pathname === `/api/plugins/${id}/reports`;
  return ok ? url.pathname + url.search : null;
}

// bridgeRequest validates a whole bridge message from a plugin page. The
// bridge is read-only: a message naming any method but GET, or carrying a
// body, is refused rather than quietly served as a read.
export function bridgeRequest(id: string, msg: { path?: unknown; method?: unknown; body?: unknown }): string | null {
  if (msg.method !== undefined && (typeof msg.method !== "string" || msg.method.toUpperCase() !== "GET")) {
    return null;
  }
  if (msg.body !== undefined && msg.body !== null) {
    return null;
  }
  return bridgePath(id, msg.path);
}

export const pluginSettingsPath = (p: { name: string }) => `/plugins/${p.name}/settings`;
