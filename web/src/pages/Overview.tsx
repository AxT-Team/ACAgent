import { ArrowRight, BellRing, Info, Server } from "lucide-react";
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
  const offline = hostList.length - online.length;
  const netIn = online.reduce((s, a) => s + (a.state.latest?.net_in ?? 0), 0);
  const netOut = online.reduce((s, a) => s + (a.state.latest?.net_out ?? 0), 0);
  const o = overview.data;
  const down = o?.monitors_down ?? 0;
  const firing = o?.alerts_firing ?? 0;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">(01) — Overview</div>
          <h1 className="page-title">
            {greeting()}，{user?.username}
            <span className="dot-accent">.</span>
          </h1>
          <p className="page-sub">
            当前 <b>{online.length}</b> 台主机在线，<b>{o?.monitors_up ?? 0}</b> 个服务运行正常
            {firing > 0 ? (
              <>
                ，<b style={{ color: "var(--red)" }}>{firing}</b> 条告警正在触发。
              </>
            ) : (
              "，没有正在触发的告警。"
            )}
          </p>
        </div>
        <Link to="/hosts" className="btn">
          <Server size={15} /> 添加主机
        </Link>
      </div>

      {firing > 0 && (
        <div className="notice danger">
          <BellRing size={16} />
          当前有 {firing} 条告警正在触发
          <Link to="/alerts" className="row" style={{ marginLeft: "auto", gap: 6 }}>
            前往告警中心 <ArrowRight size={14} />
          </Link>
        </div>
      )}

      <div className="stat-grid">
        <StatCard
          inverse
          label="Hosts online"
          caption="在线主机"
          value={online.length}
          unit={`/ ${hostList.length}`}
          pill={offline > 0 ? `-${offline}` : "OK"}
          pillTone={offline > 0 ? "red" : "gray"}
          hint={offline > 0 ? `${offline} 台离线` : "全部在线"}
        />
        <StatCard
          label="Checks up"
          caption="可用性监控"
          value={o?.monitors_up ?? 0}
          unit={`/ ${o?.monitors_total ?? 0}`}
          pill={down > 0 ? `${down} DOWN` : "100%"}
          pillTone={down > 0 ? "red" : "green"}
          hint={down > 0 ? "存在故障服务" : "服务运行正常"}
        />
        <StatCard
          label="Alerts"
          caption="告警中"
          value={firing}
          pill={firing > 0 ? "FIRING" : "±0"}
          pillTone={firing > 0 ? "red" : "gray"}
          hint="事件保留 180 天"
        />
        <StatCard
          label="Bandwidth"
          caption="实时总带宽"
          value={rate(netIn + netOut)}
          pill="LIVE"
          hint={`↓ ${rate(netIn)} · ↑ ${rate(netOut)}`}
        />
      </div>

      <div className="grid grid-main" style={{ marginTop: 24 }}>
        <Card
          title="主机状态"
          sub={`Hosts · ${online.length} online · ${offline} offline`}
          actions={
            <Link to="/hosts" className="btn btn-ghost btn-sm">
              查看全部 <ArrowRight size={13} />
            </Link>
          }
        >
          {hostList.length === 0 ? (
            <Empty
              icon={<Server size={16} />}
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
          <Card
            title="可用性"
            sub={`Checks · last ${30} results`}
            actions={
              <Link to="/monitors" className="btn btn-ghost btn-sm">
                管理 <ArrowRight size={13} />
              </Link>
            }
          >
            <MonitorList monitors={monitors.data ?? []} live={live.monitors} />
          </Card>
          <Card
            title="最近告警"
            sub="Recent events"
            actions={
              <Link to="/alerts" className="btn btn-ghost btn-sm">
                全部 <ArrowRight size={13} />
              </Link>
            }
          >
            <EventList events={o?.recent_events ?? []} />
          </Card>
        </div>
      </div>

      <div className="notice" style={{ marginTop: 24, marginBottom: 0 }}>
        <Info size={15} />
        Agent 只上报数据、执行固定类型的探测，不包含任何远程命令或终端能力。
      </div>
    </div>
  );
}

function MonitorList({ monitors, live }: { monitors: Monitor[]; live: Record<number, Monitor["status"]> }) {
  if (monitors.length === 0) {
    return (
      <Empty icon={<BellRing size={16} />} title="暂无监控项" hint="可监控 HTTP / TCP / ICMP / DNS / 证书 / 心跳" />
    );
  }
  return (
    <div className="list">
      {monitors.slice(0, 8).map((m) => {
        const status = live[m.id] ?? m.status;
        return (
          <div className="list-item" key={m.id} style={{ flexDirection: "column", alignItems: "stretch", gap: 10 }}>
            <div className="row between">
              <span className="ellipsis">{m.name}</span>
              <div className="row">
                <span className="small mono muted">{uptimePct(m.uptime_24h)}</span>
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
    return <Empty icon={<BellRing size={16} />} title="一切正常" hint="没有告警事件" />;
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
