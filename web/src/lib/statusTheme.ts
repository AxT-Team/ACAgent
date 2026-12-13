import type { PublicStatus, StatusSection, StatusTheme } from "../api/types";
import { t } from "../i18n";

type Vars = Record<string, string>;
type Mode = "light" | "dark";

export interface Preset {
  label: string;
  // swatches shown on the preset card: background, surface, accent
  swatch: [string, string, string];
  mode?: Mode;
  accent: { light: string; dark: string };
  font?: StatusTheme["font"];
  radius?: StatusTheme["radius"];
  background?: StatusTheme["background"];
  vars?: { light?: Vars; dark?: Vars };
}

const surfaces = (
  bg: string,
  panel: string,
  surface: string,
  surface2: string,
  border: string,
  strong: string,
): Vars => ({
  "--bg": bg,
  "--panel": panel,
  "--surface": surface,
  "--surface-2": surface2,
  "--hover": surface2,
  "--border": border,
  "--border-strong": strong,
});

export const presets: Record<string, Preset> = {
  default: {
    label: t("默认"),
    swatch: ["#08090a", "#16171a", "#3b82f6"],
    accent: { light: "#2563eb", dark: "#3b82f6" },
  },
  ocean: {
    label: t("海洋"),
    swatch: ["#07111c", "#10213a", "#0ea5e9"],
    accent: { light: "#0284c7", dark: "#38bdf8" },
    background: "gradient",
    vars: {
      dark: surfaces("#07111c", "#0a1624", "#0c1a2b", "#10213a", "#15283f", "#1f3a5a"),
      light: surfaces("#eef6fc", "#ffffff", "#f7fbfe", "#e6f1fa", "#d5e6f3", "#bfd6ea"),
    },
  },
  forest: {
    label: t("森林"),
    swatch: ["#07110b", "#10211a", "#22c55e"],
    accent: { light: "#15803d", dark: "#4ade80" },
    vars: {
      dark: surfaces("#07110b", "#0a170f", "#0c1a12", "#10211a", "#163024", "#1f4231"),
      light: surfaces("#f1f7f2", "#ffffff", "#f8fcf9", "#e7f1ea", "#d4e6d9", "#bcd7c3"),
    },
  },
  sunset: {
    label: t("日落"),
    swatch: ["#140b07", "#26150d", "#f97316"],
    accent: { light: "#ea580c", dark: "#fb923c" },
    background: "gradient",
    vars: {
      dark: surfaces("#140b07", "#1a0f0a", "#1e120c", "#26170f", "#332015", "#4a2e1d"),
      light: surfaces("#fff6ef", "#ffffff", "#fffaf6", "#fdeee2", "#f6dcc8", "#ecc6a8"),
    },
  },
  grape: {
    label: t("葡萄"),
    swatch: ["#0e0a16", "#1c1430", "#a855f7"],
    accent: { light: "#9333ea", dark: "#c084fc" },
    vars: {
      dark: surfaces("#0e0a16", "#130e1f", "#161124", "#1c1430", "#271c42", "#36285c"),
      light: surfaces("#f7f4fd", "#ffffff", "#fbf9fe", "#efe9fb", "#e0d6f5", "#cdbdee"),
    },
  },
  rose: {
    label: t("玫瑰"),
    swatch: ["#14090c", "#26111a", "#f43f5e"],
    accent: { light: "#e11d48", dark: "#fb7185" },
    vars: {
      dark: surfaces("#14090c", "#1a0c11", "#1e0e14", "#26111a", "#341824", "#4c2234"),
      light: surfaces("#fff4f6", "#ffffff", "#fffafb", "#fde9ed", "#f7d3db", "#efb8c5"),
    },
  },
  paper: {
    label: t("纸张"),
    swatch: ["#f7f3ea", "#fffdf8", "#b45309"],
    mode: "light",
    font: "serif",
    radius: "sharp",
    accent: { light: "#b45309", dark: "#f59e0b" },
    vars: {
      light: {
        ...surfaces("#f7f3ea", "#fffdf8", "#fffdf8", "#f1ebde", "#e5dccb", "#d6c9b1"),
        "--text": "#2b2620",
        "--text-2": "#5b5246",
        "--muted": "#8a7f70",
        "--faint": "#c2b7a5",
      },
    },
  },
  terminal: {
    label: t("终端"),
    swatch: ["#000000", "#0a140a", "#22c55e"],
    mode: "dark",
    font: "mono",
    radius: "sharp",
    background: "grid",
    accent: { light: "#15803d", dark: "#22c55e" },
    vars: {
      dark: {
        ...surfaces("#000000", "#030703", "#050a05", "#0a140a", "#0f2a12", "#1a4020"),
        "--text": "#b7f7c3",
        "--text-2": "#7fd48f",
        "--muted": "#4d8a58",
        "--faint": "#2d5234",
      },
    },
  },
  midnight: {
    label: t("午夜"),
    swatch: ["#05060f", "#11142a", "#818cf8"],
    mode: "dark",
    background: "dots",
    accent: { light: "#4f46e5", dark: "#818cf8" },
    vars: {
      dark: surfaces("#05060f", "#090b18", "#0b0d1c", "#11142a", "#1a1e3a", "#262b52"),
    },
  },
};

export const sectionMeta: Record<StatusSection, string> = {
  summary: t("状态概览"),
  uptime: t("总体可用率"),
  services: t("服务"),
  nodes: t("节点"),
};

export const defaultSections: StatusSection[] = ["summary", "uptime", "services", "nodes"];

const fonts: Record<string, string> = {
  system: 'system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
  serif: '"Source Han Serif SC", "Noto Serif SC", "Songti SC", SimSun, Georgia, "Times New Roman", serif',
  mono: '"Geist Mono", "SFMono-Regular", Menlo, Consolas, "Noto Sans CJK SC", monospace',
};

const radii: Record<string, [string, string, string]> = {
  sharp: ["2px", "2px", "4px"],
  normal: ["8px", "6px", "12px"],
  round: ["14px", "10px", "22px"],
};

const widths: Record<string, string> = { narrow: "720px", normal: "920px", wide: "1180px" };

export interface ResolvedTheme {
  preset: Preset;
  presetKey: string;
  mode: "auto" | Mode;
  background: string;
  sections: StatusSection[];
  uptimeDays: number;
  refreshS: number;
  barMode: "recent" | "daily";
}

// zoneQuery tells the server the visitor's UTC offset, so each day of the
// uptime bars starts at the visitor's midnight.
export function zoneQuery(): string {
  return `tz=${-new Date().getTimezoneOffset()}`;
}

export type ServiceItem = { key: string; name: string; group: boolean; monitors: number[] };

// serviceItems lists the blocks of a status page's services section, groups
// and standalone monitors, in the given order; the rest follow in their usual
// order. It needs the ids of a console preview.
export function serviceItems(data: PublicStatus, order: string[]): ServiceItem[] {
  const items: ServiceItem[] = [];
  const grouped = new Set<number>();
  for (const g of data.service_groups ?? []) {
    if (g.id !== undefined) {
      items.push({ key: `g:${g.id}`, name: g.name, group: true, monitors: g.monitors });
      g.monitors.forEach((i) => grouped.add(i));
    }
  }
  data.monitors.forEach((m, i) => {
    if (!grouped.has(i) && m.id !== undefined) {
      items.push({ key: `m:${m.id}`, name: m.name, group: false, monitors: [i] });
    }
  });
  const rank = (key: string) => {
    const i = order.indexOf(key);
    return i < 0 ? order.length : i;
  };
  return items.sort((a, b) => rank(a.key) - rank(b.key));
}

// orderServices rearranges a status document into the order of items, the way
// the server lays out a saved page: each group's monitors sit together.
export function orderServices(data: PublicStatus, items: ServiceItem[]): PublicStatus {
  const pos = new Map<number, number>();
  const monitors: PublicStatus["monitors"] = [];
  const place = (i: number) => {
    if (!pos.has(i) && data.monitors[i]) {
      pos.set(i, monitors.length);
      monitors.push(data.monitors[i]);
    }
  };
  items.forEach((it) => it.monitors.forEach(place));
  data.monitors.forEach((_, i) => place(i));
  const groups = data.service_groups ?? [];
  const ordered = [
    ...items.flatMap((it) => groups.filter((g) => it.group && `g:${g.id}` === it.key)),
    ...groups.filter((g) => g.id === undefined),
  ];
  return {
    ...data,
    monitors,
    service_groups:
      data.service_groups && ordered.map((g) => ({ ...g, monitors: g.monitors.map((i) => pos.get(i) ?? i) })),
  };
}

export function refreshLabel(seconds: number): string {
  return seconds % 60 === 0 ? t("{0} 分钟", seconds / 60) : t("{0} 秒", seconds);
}

export function resolveTheme(t: StatusTheme | undefined): ResolvedTheme {
  const key = t?.preset && presets[t.preset] ? t.preset : "default";
  const preset = presets[key];
  return {
    preset,
    presetKey: key,
    mode: t?.mode || preset.mode || "auto",
    background: t?.background || preset.background || "plain",
    sections: t?.sections?.length ? t.sections : defaultSections,
    uptimeDays: t?.uptime_days || 90,
    refreshS: t?.refresh_s || 15,
    barMode: t?.bar_mode || "recent",
  };
}

function hexToRgb(hex: string): string | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return m ? `${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}` : null;
}

// themeVars returns the CSS custom properties for a theme in one color mode.
export function themeVars(t: StatusTheme | undefined, mode: Mode): Vars {
  const r = resolveTheme(t);
  const vars: Vars = { ...(r.preset.vars?.[mode] ?? {}) };
  const accent = t?.accent || r.preset.accent[mode];
  const rgb = hexToRgb(accent);
  vars["--accent"] = accent;
  if (rgb) {
    vars["--accent-soft"] = `rgba(${rgb}, ${mode === "dark" ? 0.16 : 0.12})`;
    vars["--sp-accent-rgb"] = rgb;
  }
  const font = t?.font || r.preset.font;
  if (font && fonts[font]) {
    vars["--sans"] = fonts[font];
  }
  const radius = radii[t?.radius || r.preset.radius || "normal"];
  vars["--radius"] = radius[0];
  vars["--radius-sm"] = radius[1];
  vars["--sp-radius"] = radius[2];
  vars["--sp-width"] = widths[t?.width || "normal"];
  return vars;
}

// isSandboxed reports whether this document has an opaque origin, which
// acserver gives every status page through a CSP sandbox. Custom HTML and
// JavaScript only run when it does, so they can never reach the console.
export function isSandboxed(): boolean {
  return window.origin === "null";
}

export function safeHref(url: string): string | undefined {
  return /^(https?:\/\/|mailto:|\/(?!\/))/i.test(url) ? url : undefined;
}

export const themeExamples = {
  css: t(
    "/* 卡片毛玻璃效果 */\n.sp-hero,\n.sp-service,\n.sp-node {\n  backdrop-filter: blur(8px);\n}\n\n/* 标题使用强调色渐变 */\n.sp-title {\n  background: linear-gradient(90deg, var(--accent), var(--text));\n  -webkit-background-clip: text;\n  color: transparent;\n}",
  ),
  js: t(
    '// 在页头显示访客本地时间，并在每次刷新后更新故障数量\nconst clock = document.createElement("span");\nclock.className = "sp-clock";\ndocument.querySelector(".sp-links")?.prepend(clock);\nsetInterval(() => (clock.textContent = new Date().toLocaleTimeString()), 1000);\n\nwindow.addEventListener("acstatus:update", (e) => {\n  const down = e.detail.monitors.filter((m) => m.state === "down").length;\n  document.title = (down ? "(" + down + ") " : "") + document.title.replace(/^\\(\\d+\\) /, "");\n});',
  ),
  header: t(
    '<div style="text-align:center;padding:10px;font-size:13px">\n  订阅故障通知：<a href="mailto:ops@example.com">ops@example.com</a>\n</div>',
  ),
};
