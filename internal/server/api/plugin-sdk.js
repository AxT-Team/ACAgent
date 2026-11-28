// ACAgent plugin page helper. Load it from a plugin page with
//   <script src="/api/public/plugin-sdk.js"></script>
// and use window.acagent. See docs/PLUGINS.md.
(() => {
  const pending = new Map();
  const listeners = new Set();
  let seq = 0;
  let last = null;

  window.addEventListener("message", (ev) => {
    const msg = ev.data;
    if (ev.source !== window.parent || !msg || typeof msg !== "object") return;
    if (msg.type === "acagent:data") {
      last = msg;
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
    // onData calls fn with { theme, plugin, hosts } now and on every change.
    onData(fn) {
      listeners.add(fn);
      if (last) fn(last);
      return () => listeners.delete(fn);
    },
  };

  window.parent.postMessage({ type: "acagent:ready" }, "*");
})();
