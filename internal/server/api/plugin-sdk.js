// ACAgent plugin page helper. Load it from a plugin page with
//   <script src="/api/public/plugin-sdk.js"></script>
// and use window.acagent. It also keeps <html data-theme="light|dark"> in
// step with the console, which is what plugin-ui.css styles against. See
// docs/PLUGINS.md.
(() => {
  const pending = new Map();
  const listeners = new Set();
  let seq = 0;
  let last = null;
  const themeListeners = new Set();

  // The console names its theme in the frame URL so the first paint is
  // right; after that it arrives with every acagent:data message.
  const initial = /[#&]acagent-theme=(light|dark)/.exec(location.hash);
  let theme = initial ? initial[1] : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  const applyTheme = (t) => {
    if (t !== "light" && t !== "dark") return;
    const changed = t !== theme;
    theme = t;
    const root = document.documentElement;
    root.dataset.theme = t;
    // Matching the console's colour scheme keeps the frame transparent.
    root.style.colorScheme = t;
    if (changed) themeListeners.forEach((fn) => fn(t));
  };
  applyTheme(theme);

  window.addEventListener("message", (ev) => {
    const msg = ev.data;
    if (ev.source !== window.parent || !msg || typeof msg !== "object") return;
    if (msg.type === "acagent:data") {
      last = msg;
      applyTheme(msg.theme);
      listeners.forEach((fn) => fn(msg));
    }
    if (msg.type === "acagent:api:result") {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (p) msg.ok ? p.resolve(msg.data) : p.reject(new Error(msg.error));
    }
  });

  window.acagent = {
    // get reads a panel API path, e.g. acagent.get("/api/agents").
    get(path) {
      return new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        window.parent.postMessage({ type: "acagent:api", id, path }, "*");
      });
    },
    // theme is "light" or "dark"; onTheme calls fn with it now and on change.
    get theme() {
      return theme;
    },
    onTheme(fn) {
      themeListeners.add(fn);
      fn(theme);
      return () => themeListeners.delete(fn);
    },
    // h builds an element: acagent.h("td", { class: "ac-num" }, "42").
    // Text goes in as text, never as HTML.
    h(tag, attrs, ...children) {
      const el = document.createElement(tag);
      for (const [k, v] of Object.entries(attrs || {})) {
        if (v === false || v === null || v === undefined) continue;
        if (k === "class") el.className = v;
        else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
        else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? "" : v);
      }
      for (const c of children.flat()) {
        if (c === null || c === undefined || c === false) continue;
        el.append(c instanceof Node ? c : String(c));
      }
      return el;
    },
    // onData calls fn with { theme, plugin, hosts } now and on every change.
    onData(fn) {
      listeners.add(fn);
      if (last) fn(last);
      return () => listeners.delete(fn);
    },
  };

  window.parent.postMessage({ type: "acagent:ready" }, "*");
})();
