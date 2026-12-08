import { lang, t } from "../i18n";
const units = ["B", "KB", "MB", "GB", "TB", "PB"];

export function bytes(n: number | undefined, digits = 1): string {
  if (!n || n < 0) {
    return "0 B";
  }
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : digits)} ${units[i]}`;
}

export function rate(n: number | undefined): string {
  return `${bytes(n)}/s`;
}

export function pct(used: number | undefined, total: number | undefined): number {
  if (!used || !total) {
    return 0;
  }
  return Math.min(100, (used / total) * 100);
}

export function duration(seconds: number | undefined): string {
  if (!seconds) {
    return "-";
  }
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) {
    return t("{0} 天 {1} 小时", d, h);
  }
  if (h > 0) {
    return t("{0} 小时 {1} 分", h, m);
  }
  return t("{0} 分钟", m);
}

export function ago(ms: number | undefined): string {
  if (!ms) {
    return t("从未");
  }
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) {
    return t("{0} 秒前", s);
  }
  if (s < 3600) {
    return t("{0} 分钟前", Math.floor(s / 60));
  }
  if (s < 86400) {
    return t("{0} 小时前", Math.floor(s / 3600));
  }
  return t("{0} 天前", Math.floor(s / 86400));
}

export function dateTime(ms: number | undefined): string {
  if (!ms) {
    return "-";
  }
  return new Date(ms).toLocaleString(lang, { hour12: false });
}

export function uptimePct(v: number | undefined): string {
  if (v === undefined || v < 0) {
    return "—";
  }
  return `${(v * 100).toFixed(v === 1 ? 0 : 2)}%`;
}

export function greeting(): string {
  const h = new Date().getHours();
  if (h < 6) {
    return t("夜深了");
  }
  if (h < 12) {
    return t("早上好");
  }
  if (h < 18) {
    return t("下午好");
  }
  return t("晚上好");
}

export function clock(ms: number | undefined): string {
  if (!ms) {
    return "-";
  }
  return new Date(ms).toLocaleTimeString(lang, { hour12: false });
}

export function shortDate(ms: number): string {
  const d = new Date(ms);
  return t("{0}月{1}日", d.getMonth() + 1, d.getDate());
}

// splitRate turns "12.3 KB/s" into ["12.3", "KB/s"] for big-number layouts.
export function splitRate(n: number | undefined): [string, string] {
  const [value, unit] = rate(n).split(" ");
  return [value, unit];
}
