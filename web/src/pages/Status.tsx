import type { DayUptime, PublicStatus } from "../api/types";
import { Progress } from "../components/ui/Progress";
import { useApi } from "../hooks/useApi";
import { rate } from "../lib/format";

function ratio(days: DayUptime[]): number {
  const total = days.reduce((s, d) => s + d.total, 0);
  const ok = days.reduce((s, d) => s + d.ok, 0);
  return total === 0 ? -1 : ok / total;
}

function pctText(r: number): string {
  return r < 0 ? "—" : `${(r * 100).toFixed(2)}%`;
}

function shortDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function UptimeBars({ days, compact }: { days: DayUptime[]; compact?: boolean }) {
  return (
    <div className={`uptime-bars ${compact ? "compact" : ""}`}>
      {days.map((d) => {
        const r = d.total === 0 ? -1 : d.ok / d.total;
        const cls = r < 0 ? "none" : r < 0.95 ? "bad" : r < 0.995 ? "warn" : "";
        const height = compact || r < 0 ? 100 : 72 + r * 28;
        const title = `${shortDate(d.day)} · ${r < 0 ? "无数据" : pctText(r)}`;
        return <span key={d.day} className={cls} style={{ height: `${height}%` }} title={title} />;
      })}
    </div>
  );
}

export function StatusPage() {
  const status = useApi<PublicStatus>("/api/public/status", 15000);
  const s = status.data;
  const days = s?.days ?? [];
  const downMonitors = s ? s.monitors.filter((m) => m.state === "down").length : 0;
  const offlineAgents = s ? s.agents.filter((a) => !a.online).length : 0;
  const updated = s ? new Date(s.server_time) : null;
  const groups = new Map<string, NonNullable<typeof s>["agents"]>();
  for (const a of s?.agents ?? []) {
    const key = a.group || "节点";
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }

  return (
    <div>
      <header className="status-top">
        <div className="status-top-inner">
          <div className="brand-logo">
            ACAgent<span className="dot-accent">.</span>
          </div>
          <span className="tag">Status</span>
        </div>
      </header>

      <div className="status-wrap">
        <h1 className="status-title">系统状态</h1>
        <p className="page-sub">实时监控所有服务和节点的运行状态</p>

        <div
          className="status-state"
          style={{
            color: downMonitors + offlineAgents > 0 ? "var(--red)" : undefined,
          }}
        >
          {!s
            ? "加载中…"
            : downMonitors + offlineAgents === 0
              ? "所有服务运行正常"
              : [downMonitors > 0 && `${downMonitors} 个服务故障`, offlineAgents > 0 && `${offlineAgents} 个节点离线`]
                  .filter(Boolean)
                  .join("，")}
        </div>
        <div className="status-meta">
          <span>过去 90 天可用性 {pctText(ratio(days))}</span>
          {updated && (
            <span>
              最后更新{" "}
              {updated.toLocaleTimeString("zh-CN", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
          )}
        </div>

        <div className="section-title" style={{ justifyContent: "space-between" }}>
          <span>稳定率</span>
          <span className="small muted">过去 90 天 {pctText(ratio(days))}</span>
        </div>
        <UptimeBars days={days} />
        {days.length > 0 && (
          <div className="uptime-axis">
            <span>{shortDate(days[0].day)}</span>
            <span>{shortDate(days[Math.floor(days.length / 2)].day)}</span>
            <span>今天</span>
          </div>
        )}

        <div className="section-title">服务</div>
        {s && s.monitors.length === 0 && <div className="muted">暂无公开的监控项</div>}
        <div className="svc-group">
          {s?.monitors.map((m) => (
            <div className="svc" key={m.name}>
              <div style={{ minWidth: 0 }}>
                <div className="svc-name ellipsis">{m.name}</div>
                <div className="small muted mono">
                  {m.type.toUpperCase()} · 90d {pctText(ratio(m.days))}
                </div>
              </div>
              <UptimeBars days={m.days} compact />
              <div className={`svc-state ${m.state === "down" ? "bad" : ""}`}>
                {m.state === "down" ? "故障" : m.state === "up" ? "正常" : "等待"}
              </div>
            </div>
          ))}
        </div>

        {groups.size > 0 && <div className="section-title">节点</div>}
        {[...groups.entries()].map(([group, agents]) => (
          <div className="svc-group" key={group}>
            <div className="svc-group-label">{group}</div>
            {agents.map((a) => (
              <div className="svc" key={a.name}>
                <div style={{ minWidth: 0 }}>
                  <div className="svc-name ellipsis">{a.name}</div>
                  <div className="small muted mono">
                    ↓ {rate(a.net_in)} · ↑ {rate(a.net_out)}
                  </div>
                </div>
                <div className="host-meters">
                  <Progress label="CPU" value={a.cpu} />
                  <Progress label="MEM" value={a.mem_pct} />
                  <Progress label="DISK" value={a.disk_pct} />
                </div>
                <div className={`svc-state ${a.online ? "" : "bad"}`}>{a.online ? "在线" : "离线"}</div>
              </div>
            ))}
          </div>
        ))}

        <div className="uptime-axis" style={{ marginTop: 64 }}>
          <span>Powered by ACAgent</span>
          <span>数据每 15 秒刷新</span>
        </div>
      </div>
    </div>
  );
}
