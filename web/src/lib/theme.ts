import { useSyncExternalStore } from "react";

export type Theme = "dark" | "light";

const KEY = "acagent.theme";
const EVENT = "acagent:theme";

export function getTheme(): Theme {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

// Storage access throws in documents with an opaque origin, such as the
// sandboxed public status page.
function readSaved(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // not persisted
  }
  window.dispatchEvent(new Event(EVENT));
}

// ThemePref is what the user chose; "system" follows the OS preference.
export type ThemePref = Theme | "system";

const systemLight = () => window.matchMedia("(prefers-color-scheme: light)");

export function getThemePref(): ThemePref {
  const saved = readSaved();
  return saved === "light" || saved === "dark" ? saved : "system";
}

export function setThemePref(pref: ThemePref) {
  if (pref !== "system") {
    setTheme(pref);
    return;
  }
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing saved
  }
  document.documentElement.dataset.theme = systemLight().matches ? "light" : "dark";
  window.dispatchEvent(new Event(EVENT));
}

// initTheme applies the saved theme before the first render; without a saved
// choice it follows the OS preference, including later changes.
export function initTheme() {
  const saved = readSaved();
  const theme: Theme = saved === "light" || saved === "dark" ? saved : systemLight().matches ? "light" : "dark";
  document.documentElement.dataset.theme = theme;
  systemLight().addEventListener("change", () => {
    if (getThemePref() === "system") {
      setThemePref("system");
    }
  });
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, getTheme);
}

export function useThemePref(): ThemePref {
  return useSyncExternalStore(subscribe, getThemePref);
}

// cssVar resolves "var(--name)" to its current computed value, for canvas
// drawing code that cannot use CSS variables directly.
export function cssVar(value: string): string {
  const m = value.match(/^var\((--[\w-]+)\)$/);
  if (!m) {
    return value;
  }
  return getComputedStyle(document.documentElement).getPropertyValue(m[1]).trim() || value;
}
