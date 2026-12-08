import serverEn from "../../../internal/server/i18n/en-US.json";
import en from "./en-US.json";

export type Lang = "zh-CN" | "en-US";

export const languages: { value: Lang; label: string }[] = [
  { value: "zh-CN", label: "简体中文" },
  { value: "en-US", label: "English" },
];

const storageKey = "acagent.lang";

function detect(): Lang {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === "zh-CN" || saved === "en-US") {
      return saved;
    }
  } catch {
    // storage is unavailable in sandboxed documents
  }
  const preferred = (typeof navigator === "undefined" ? "" : (navigator.languages?.[0] ?? navigator.language)) || "";
  return preferred.toLowerCase().startsWith("zh") ? "zh-CN" : "en-US";
}

export const lang: Lang = detect();

if (typeof document !== "undefined") {
  document.documentElement.lang = lang;
}

// Texts are written in Chinese in the source and looked up as keys, so the
// Chinese UI needs no catalog. A reload applies the new language everywhere,
// including texts computed when a module loads.
export function setLang(next: Lang) {
  try {
    localStorage.setItem(storageKey, next);
  } catch {
    return;
  }
  window.location.reload();
}

const catalog: Record<string, string> | null = lang === "en-US" ? (en as Record<string, string>) : null;

export function t(key: string, ...args: (string | number)[]): string {
  const text = catalog?.[key] ?? key;
  return args.length === 0 ? text : text.replace(/\{(\d+)\}/g, (m, i: string) => (i in args ? String(args[+i]) : m));
}

// Server messages are Go format strings filled in on the server, e.g.
// "%s最多 %d 个字符", translated with the server's own catalog: tServer
// matches them against its templates, most specific first, and translates
// the filled-in values that are catalog keys themselves.
const serverCatalog: Record<string, string> | null = lang === "en-US" ? (serverEn as Record<string, string>) : null;
const token = /%%|%(?:\[\d+\])?[-+# 0]*\d*(?:\.\d+)?[sdqvfw]/g;
let templates: { re: RegExp; out: string }[] | null = null;

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compile(): { re: RegExp; out: string }[] {
  const list: { re: RegExp; out: string; literal: number }[] = [];
  for (const [key, out] of Object.entries(serverCatalog ?? {})) {
    const verbs = key.match(token) ?? [];
    if (!verbs.some((v) => v !== "%%")) {
      continue;
    }
    let src = "";
    let literal = 0;
    for (const [i, part] of key.split(token).entries()) {
      literal += part.length;
      src += escape(part);
      const v = verbs[i];
      if (v === undefined) {
        break;
      }
      src += v === "%%" ? "%" : v.endsWith("d") ? "(-?\\d+)" : v.endsWith("f") ? "(-?[\\d.]+)" : "(.+?)";
    }
    list.push({ re: new RegExp(`^${src}$`, "s"), out, literal });
  }
  return list.sort((a, b) => b.literal - a.literal);
}

export function tServer(msg: string | undefined): string {
  if (!msg || !serverCatalog) {
    return msg ?? "";
  }
  if (msg in serverCatalog) {
    return serverCatalog[msg];
  }
  templates ??= compile();
  for (const { re, out } of templates) {
    const m = re.exec(msg);
    if (m) {
      let next = 1;
      return out.replace(token, (v) => {
        if (v === "%%") {
          return "%";
        }
        const explicit = /^%\[(\d+)\]/.exec(v);
        const i = explicit ? +explicit[1] : next;
        next = i + 1;
        return i < m.length ? tServer(m[i]) : v;
      });
    }
  }
  return msg;
}
