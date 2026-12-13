import type { Tone } from "../components/ui/Badge";
import type { ConfigField, ConfigText, PluginHostState, PluginTarget } from "../api/types";
import { lang, t } from "../i18n";

export const pluginRisk = t(
  "插件是第三方程序，ACAgent 官方不审核、不担保。信任后它会在主机上以 Agent 服务的权限运行，没有额外的沙箱：能读取 Agent 能读取的内容、访问网络，并把数据发回面板。插件自带的页面可以读取面板里的监控数据（不含凭据、API Key 和用户，也不能修改任何东西）并联网，读到的数据可以被发到外部。只安装你了解来源并愿意承担风险的插件。",
);

export const pluginsSnippet = `plugins:
  enabled: true`;

export const trustCommand = (id: string) => `sudo acagent plugin trust ${id}`;

export const trustOfficialCommand = "sudo acagent plugin trust --official";

// SECRET_MASK starts the value the server shows for a saved secret. Sent
// back unchanged, it keeps the secret.
export const SECRET_MASK = "********";

export const isMasked = (v: unknown) => typeof v === "string" && v.startsWith(SECRET_MASK);

export function configText(text: ConfigText | undefined, fallback = ""): string {
  if (!text) return fallback;
  return text[lang] ?? text[""] ?? text["en-US"] ?? text["zh-CN"] ?? Object.values(text)[0] ?? fallback;
}

export function parseConfig(raw: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(raw || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

// withDefaults fills in the defaults of fields that are not set.
export function withDefaults(fields: ConfigField[], cfg: Record<string, unknown>): Record<string, unknown> {
  const out = { ...cfg };
  for (const f of fields) {
    if (out[f.key] === undefined && f.default !== undefined) {
      out[f.key] = f.default;
    }
  }
  return out;
}

const empty = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

// missingRequired returns the label of the first required field left empty.
export function missingRequired(fields: ConfigField[], cfg: Record<string, unknown>): string | null {
  for (const f of fields) {
    const v = cfg[f.key];
    if (f.required && empty(v)) return configText(f.label, f.key);
    if (f.type === "list" && Array.isArray(v)) {
      for (const item of v) {
        const miss = missingRequired(f.fields ?? [], (item ?? {}) as Record<string, unknown>);
        if (miss) return `${configText(f.label, f.key)} / ${miss}`;
      }
    }
  }
  return null;
}

// stripSecrets removes secret fields, for what a plugin page is given.
export function stripSecrets(fields: ConfigField[], cfg: Record<string, unknown>): Record<string, unknown> {
  const out = { ...cfg };
  for (const f of fields) {
    if (f.type === "secret") {
      delete out[f.key];
    } else if (f.type === "list" && Array.isArray(out[f.key])) {
      out[f.key] = (out[f.key] as unknown[]).map((it) =>
        it && typeof it === "object" ? stripSecrets(f.fields ?? [], it as Record<string, unknown>) : it,
      );
    }
  }
  return out;
}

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

// compareVersions orders "1.2.10" after "1.2.9": dot-separated numbers, then a
// pre-release ("1.0.0-beta") before its release. A leading "v" is ignored.
export function compareVersions(a: string, b: string): number {
  const split = (v: string) => {
    const [main, pre = ""] = v.trim().replace(/^v/i, "").split("-", 2);
    return { nums: main.split(".").map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const x = split(a);
  const y = split(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre.localeCompare(y.pre, undefined, { numeric: true });
}
