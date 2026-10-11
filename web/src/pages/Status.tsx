import { Activity, Server } from "lucide-react";
import type { PublicStatus } from "../api/types";
import { MonitorBadge, OnlineBadge } from "../components/ui/Badge";
import { Beats } from "../components/ui/Beats";
import { Card } from "../components/ui/Card";
import { Empty } from "../components/ui/Empty";
import { Progress } from "../components/ui/Progress";
import { useApi } from "../hooks/useApi";
import { rate, uptimePct } from "../lib/format";

export function StatusPage() {
  const status = useApi<PublicStatus>("/api/public/status", 15000);
  const s = status.data;
  const allUp = s ? s.monitors.every((m) => m.state !== "down") && s.agents.every((a) => a.online) : true;

  return (
    <div className="status-wrap">
      <div className="brand" style={{ padding: "0 0 28px" }}>
        <div className="brand-logo">A</div>
        <div>
          <div className="brand-name">服务状态</div>
          <div className="brand-sub">Powered by ACAgent</div>
        </div>
      </div>

      <div className={`notice ${allUp ? "" : "danger"}`} style={{ fontSize: 15 }}>
        <Activity size={18} />
        {allUp ? "所有服务运行正常" : "部分服务出现异常"}
      </div>

      <Card title="服务" icon={<Activity size={16} className="muted" />}>
        {!s || s.monitors.length === 0 ? (
          <Empty icon={<Activity size={18} />} title="暂无公开的监控项" />
        ) : (
          <div className="list">
            {s.monitors.map((m) => (
              <div className="list-item" key={m.name} style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
                <div className="row between">
                  <span>{m.name}</span>
                  <div className="row">
                    <span className="small muted">24h {uptimePct(m.uptime_24h)}</span>
                    <MonitorBadge state={m.state} />
                  </div>
                </div>
                <Beats results={m.recent} />
              </div>
            ))}
          </div>
        )}
      </Card>

      {s && s.agents.length > 0 && (
        <Card title="节点" icon={<Server size={16} className="muted" />} className="mt">
          <div className="grid grid-3">
            {s.agents.map((a) => (
              <div className="card card-body" key={a.name} style={{ background: "var(--inset)" }}>
                <div className="row between">
                  <strong>{a.name}</strong>
                  <OnlineBadge online={a.online} />
                </div>
                <div className="stack" style={{ marginTop: 14, gap: 10 }}>
                  <Progress label="CPU" value={a.cpu} />
                  <Progress label="内存" value={a.mem_pct} />
                  <Progress label="磁盘" value={a.disk_pct} />
                </div>
                <div className="small muted" style={{ marginTop: 10 }}>
                  ↓ {rate(a.net_in)} · ↑ {rate(a.net_out)}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
