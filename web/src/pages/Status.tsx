import { ArrowUpRight } from "lucide-react";
import type { DayUptime, PublicStatus } from "../api/types";
import { Logo } from "../components/ui/Logo";
import { Progress } from "../components/ui/Progress";
import { StatusIcon } from "../components/ui/StatusIcon";
import { useApi } from "../hooks/useApi";
import { clock, rate, shortDate } from "../lib/format";

function ratio(days: DayUptime[]): number {
  const total = days.reduce((s, d) => s + d.total, 0);
  const ok = days.reduce((s, d) => s + d.ok, 0);
  return total === 0 ? -1 : ok / total;
}

function pctText(r: number): string {
  return r < 0 ? "—" : `${(r * 100).toFixed(2)}%`;
}

function UptimeBars({ days, compact }: { days: DayUptime[]; compact?: boolean }) {
  return (
    <div className={`uptime-bars ${compact ? "compact" : ""}`}>
      {days.map((d) => {
        const r = d.total === 0 ? -1 : d.ok / d.total;
        const cls = r < 0 ? "none" : r < 0.95 ? "bad" : r < 0.995 ? "warn" : "";
        const tip = r < 0 ? `${shortDate(d.day)}\n无数据` : `${shortDate(d.day)}\n${pctText(r)} · ${d.total} 次检查`;
        return <span key={d.day} className={cls} data-tip={tip} />;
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
  const problems = downMonitors + offlineAgents;

  const groups = new Map<string, NonNullable<typeof s>["agents"]>();
  for (const a of s?.agents ?? []) {
    const key = a.group || "节点";
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }

  let headline = "加载中…";
  if (s && problems === 0) {
    headline = "所有系统运行正常";
  } else if (s) {
    const parts: string[] = [];
    if (downMonitors > 0) {
      parts.push(`${downMonitors} 个服务故障`);
    }
    if (offlineAgents > 0) {
      parts.push(`${offlineAgents} 个节点离线`);
    }
    headline = parts.join("，");
  }

  return (
    <div>
      <header className="status-top">
        <div className="status-top-inner">
          <Logo />
          <a className="btn btn-ghost btn-sm" href="/">
            控制台
            <ArrowUpRight size={12} />
          </a>
        </div>
      </header>

      <div className="status-wrap">
        <div className={`status-hero ${problems > 0 ? "bad" : ""}`}>
          <StatusIcon state={!s ? "pending" : problems > 0 ? "down" : "up"} size={28} />
          <div>
            <h2>{headline}</h2>
            <div className="meta">
              <span>90 天可用率 {pctText(ratio(days))}</span>
              {s && <span>更新于 {clock(s.server_time)}</span>}
            </div>
          </div>
        </div>

        <div className="section-head" style={{ marginTop: 48 }}>
          <div className="section-title">
            总体可用率
            <span className="muted">90d</span>
          </div>
          <span className="mono muted">{pctText(ratio(days))}</span>
        </div>
        <UptimeBars days={days} />
        {days.length > 0 && (
          <div className="uptime-axis">
            <span>{shortDate(days[0].day)}</span>
            <span>{shortDate(days[Math.floor(days.length / 2)].day)}</span>
            <span>今天</span>
          </div>
        )}

        {s && s.monitors.length > 0 && (
          <>
            <div className="section-head" style={{ marginTop: 56 }}>
              <div className="section-title">
                服务
                <span className="muted">{s.monitors.length}</span>
              </div>
            </div>
            {s.monitors.map((m) => (
              <div className="svc" key={m.name}>
                <div style={{ minWidth: 0 }}>
                  <div className="svc-name">
                    <StatusIcon state={m.state === "down" ? "down" : m.state === "up" ? "up" : "pending"} />
                    <span className="ellipsis">{m.name}</span>
                  </div>
                  <div className="lrow-sub mono">
                    {m.type.toUpperCase()} · {pctText(ratio(m.days))}
                  </div>
                </div>
                <UptimeBars days={m.days} compact />
                <div className={`svc-state ${m.state === "down" ? "bad" : ""}`}>
                  {m.state === "down" ? "故障" : m.state === "up" ? "正常" : "等待"}
                </div>
              </div>
            ))}
          </>
        )}

        {[...groups.entries()].map(([group, agents]) => (
          <div key={group}>
            <div className="svc-group-label">{group}</div>
            {agents.map((a) => (
              <div className="svc" key={a.name}>
                <div style={{ minWidth: 0 }}>
                  <div className="svc-name">
                    <StatusIcon state={a.online ? "up" : "offline"} />
                    <span className="ellipsis">{a.name}</span>
                  </div>
                  <div className="lrow-sub mono">
                    ↓ {rate(a.net_in)} · ↑ {rate(a.net_out)}
                  </div>
                </div>
                <div className="node-meters">
                  <Progress label="CPU" value={a.cpu} />
                  <Progress label="MEM" value={a.mem_pct} />
                  <Progress label="DISK" value={a.disk_pct} />
                </div>
                <div className={`svc-state ${a.online ? "" : "bad"}`}>{a.online ? "在线" : "离线"}</div>
              </div>
            ))}
          </div>
        ))}

        <div className="status-foot">
          <span>Powered by ACAgent</span>
          <span>每 15 秒自动刷新</span>
        </div>
      </div>
    </div>
  );
}
