import { Activity, ArrowDownUp, BellRing, Info, Server } from "lucide-react";
import { Link } from "react-router-dom";
import type { Agent, AlertEvent, Monitor, Overview } from "../api/types";
import { HostCard } from "../components/HostCard";
import { Badge, MonitorBadge } from "../components/ui/Badge";
import { Beats } from "../components/ui/Beats";
import { Card } from "../components/ui/Card";
import { Empty } from "../components/ui/Empty";
import { StatCard } from "../components/ui/StatCard";
import { useApi } from "../hooks/useApi";
import { useAuth } from "../hooks/useAuth";
import { mergeAgents, useLive } from "../hooks/useLive";
import { ago, greeting, rate, uptimePct } from "../lib/format";

export function OverviewPage() {
  const { user } = useAuth();
  const live = useLive();
  const overview = useApi<Overview>("/api/overview", 10000);
  const agents = useApi<Agent[]>("/api/agents", 30000);
  const monitors = useApi<Monitor[]>("/api/monitors", 20000);

  const hostList = mergeAgents(agents.data, live);
  const online = hostList.filter((a) => a.state.online);
  const netIn = online.reduce((s, a) => s + (a.state.latest?.net_in ?? 0), 0);
  const netOut = online.reduce((s, a) => s + (a.state.latest?.net_out ?? 0), 0);
  const o = overview.data;

  return (
    <div className="page">
      {o && o.alerts_firing > 0 ? (
        <div className="notice danger">
          <BellRing size={16} />
          当前有 {o.alerts_firing} 条告警正在触发，
          <Link to="/alerts" style={{ color: "var(--accent)" }}>
            前往告警中心
          </Link>
        </div>
      ) : (
        <div className="notice">
          <Info size={16} />
          Agent 只上报数据、执行固定类型的探测，不包含任何远程命令或终端能力。
        </div>
      )}

      <div className="page-head">
        <div>
          <h1 className="page-title">
            {greeting()}，{user?.username}
          </h1>
          <p className="page-sub">这里是所有主机和服务的运行概况</p>
        </div>
      </div>

      <div className="grid grid-4">
        <StatCard
          icon={<Server size={18} />}
          label="在线主机"
          value={online.length}
          unit={`/ ${hostList.length}`}
          hint={hostList.length - online.length > 0 ? `${hostList.length - online.length} 台离线` : "全部在线"}
          tone="blue"
        />
        <StatCard
          icon={<Activity size={18} />}
          label="可用性监控"
          value={o?.monitors_up ?? 0}
          unit={`/ ${o?.monitors_total ?? 0}`}
          hint={o && o.monitors_down > 0 ? `${o.monitors_down} 个故障` : "服务运行正常"}
          tone="green"
        />
        <StatCard
          icon={<BellRing size={18} />}
          label="告警中"
          value={o?.alerts_firing ?? 0}
          hint="最近 180 天事件可在告警中心查看"
          tone={o && o.alerts_firing > 0 ? "red" : "amber"}
        />
        <StatCard
          icon={<ArrowDownUp size={18} />}
          label="实时总带宽"
          value={rate(netIn + netOut)}
          hint={`↓ ${rate(netIn)} · ↑ ${rate(netOut)}`}
          tone="violet"
        />
      </div>

      <div className="grid grid-main mt">
        <Card
          title="主机状态"
          icon={<Server size={16} className="muted" />}
          actions={
            <Link to="/hosts" className="btn btn-sm">
              全部主机
            </Link>
          }
        >
          {hostList.length === 0 ? (
            <Empty
              icon={<Server size={18} />}
              title="还没有接入主机"
              hint="在主机页面添加一台主机，并在服务器上运行安装命令"
              action={
                <Link to="/hosts" className="btn btn-primary">
                  添加主机
                </Link>
              }
            />
          ) : (
            <div className="grid grid-2">
              {hostList.slice(0, 6).map((a) => (
                <HostCard key={a.id} agent={a} />
              ))}
            </div>
          )}
        </Card>

        <div className="stack">
          <Card title="可用性" icon={<Activity size={16} className="muted" />}>
            <MonitorList monitors={monitors.data ?? []} live={live.monitors} />
          </Card>
          <Card title="最近告警" icon={<BellRing size={16} className="muted" />}>
            <EventList events={o?.recent_events ?? []} />
          </Card>
        </div>
      </div>
    </div>
  );
}

function MonitorList({ monitors, live }: { monitors: Monitor[]; live: Record<number, Monitor["status"]> }) {
  if (monitors.length === 0) {
    return <Empty icon={<Activity size={18} />} title="暂无监控项" hint="可监控 HTTP / TCP / ICMP / DNS / 证书 / 心跳" />;
  }
  return (
    <div className="list">
      {monitors.slice(0, 8).map((m) => {
        const status = live[m.id] ?? m.status;
        return (
          <div className="list-item" key={m.id} style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
            <div className="row between">
              <span className="ellipsis">{m.name}</span>
              <div className="row">
                <span className="small muted">{uptimePct(m.uptime_24h)}</span>
                <MonitorBadge state={status.state} enabled={m.enabled} />
              </div>
            </div>
            <Beats results={m.recent.map((r) => r.ok)} size={30} />
          </div>
        );
      })}
    </div>
  );
}

export function EventList({ events }: { events: AlertEvent[] }) {
  if (events.length === 0) {
    return <Empty icon={<BellRing size={18} />} title="一切正常" hint="没有告警事件" />;
  }
  return (
    <div className="list">
      {events.map((e) => (
        <div className="list-item" key={e.id}>
          <Badge tone={e.state === "firing" ? "red" : "green"} dot>
            {e.state === "firing" ? "告警" : "恢复"}
          </Badge>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="ellipsis">{e.message}</div>
            <div className="small muted">
              {e.rule_name} · {ago(e.started_at)}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
