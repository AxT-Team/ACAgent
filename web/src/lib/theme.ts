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

// initTheme applies the saved theme before the first render; without a saved
// choice it follows the OS preference.
export function initTheme() {
  const saved = readSaved();
  const theme: Theme =
    saved === "light" || saved === "dark"
      ? saved
      : window.matchMedia("(prefers-color-scheme: light)").matches
        ? "light"
        : "dark";
  document.documentElement.dataset.theme = theme;
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, getTheme);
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
