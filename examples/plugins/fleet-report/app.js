// The page has no session of its own. acagent.get() asks the panel to read
// an API path for it; the panel only passes on reads of monitoring data.
function cell(text) {
  const td = document.createElement("td");
  td.textContent = text;
  return td;
}
const pct = (v) => (v === null ? "-" : v.toFixed(1) + "%");

async function load() {
  const note = document.getElementById("note");
  try {
    const hosts = await acagent.get("/api/agents");
    const rows = [];
    for (const h of hosts) {
      const points = await acagent.get("/api/agents/" + h.id + "/metrics?range=24h");
      const cpu = points.map((p) => p.cpu);
      const mem = points.map((p) => p.mem_used);
      const total = h.host_info.mem_total;
      const tr = document.createElement("tr");
      if (!h.state.online) tr.className = "off";
      tr.append(
        cell(h.name),
        cell(h.state.online ? "在线" : "离线"),
        cell(pct(cpu.length ? cpu.reduce((a, b) => a + b, 0) / cpu.length : null)),
        cell(pct(cpu.length ? Math.max(...cpu) : null)),
        cell(pct(mem.length && total ? (Math.max(...mem) / total) * 100 : null)),
      );
      rows.push(tr);
    }
    document.getElementById("rows").replaceChildren(...rows);
    document.getElementById("table").hidden = false;
    note.hidden = true;
  } catch (err) {
    note.hidden = false;
    note.textContent = "读取失败：" + err.message;
  }
}

acagent.onData((msg) => document.body.classList.toggle("dark", msg.theme === "dark"));
load();
