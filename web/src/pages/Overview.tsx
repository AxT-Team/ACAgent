import { Activity, ArrowRight, BellRing, Gauge, Plus, Server, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import type { Agent, AlertEvent, Monitor, Overview } from "../api/types";
import { Beats, type Beat } from "../components/ui/Beats";
import { Card } from "../components/ui/Card";
import { Empty } from "../components/ui/Empty";
import { Progress } from "../components/ui/Progress";
import { Sparkline } from "../components/ui/Sparkline";
import { StatCard } from "../components/ui/StatCard";
import { StatusIcon } from "../components/ui/StatusIcon";
import { useApi } from "../hooks/useApi";
import { useAuth } from "../hooks/useAuth";
import { mergeAgents, useLive } from "../hooks/useLive";
import { ago, greeting, pct, rate, splitRate, uptimePct } from "../lib/format";
import { beatsOf, monitorKind } from "../lib/status";

// combineBeats folds every monitor's recent results into one strip: a slot
// is green only if every monitor that has a result there succeeded.
function combineBeats(list: Monitor[], size = 40): Beat[] {
  const out: Beat[] = [];
  for (let i = 1; i <= size; i++) {
    let seen = 0;
    let failed = 0;
    for (const m of list) {
      const r = m.recent[m.recent.length - i];
      if (r) {
        seen++;
        if (!r.ok) {
          failed++;
        }
      }
    }
    if (seen === 0) {
      break;
    }
    out.unshift({ ok: failed === 0, tip: failed > 0 ? `${failed} 项失败` : `${seen} 项正常` });
  }
  return out;
}

export function OverviewPage() {
  const { user } = useAuth();
  const live = useLive();
  const overview = useApi<Overview>("/api/overview", 10000);
  const agents = useApi<Agent[]>("/api/agents", 30000);
  const monitors = useApi<Monitor[]>("/api/monitors", 20000);

  const hosts = mergeAgents(agents.data, live);
  const online = hosts.filter((a) => a.state.online);
  const offline = hosts.length - online.length;
  const netIn = online.reduce((s, a) => s + (a.state.latest?.net_in ?? 0), 0);
  const netOut = online.reduce((s, a) => s + (a.state.latest?.net_out ?? 0), 0);
  const [bwValue, bwUnit] = splitRate(netIn + netOut);
  const inShare = netIn + netOut > 0 ? (netIn / (netIn + netOut)) * 100 : 50;

  const o = overview.data;
  const firing = o?.alerts_firing ?? 0;
  const down = o?.monitors_down ?? 0;
  const mons = monitors.data ?? [];
  const measured = mons.filter((m) => m.enabled && m.uptime_24h >= 0);
  const avgUptime = measured.length > 0 ? measured.reduce((s, m) => s + m.uptime_24h, 0) / measured.length : -1;
  const events = o?.recent_events ?? [];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">
            {greeting()}，{user?.username}
          </h1>
          <p className="page-sub">
            <b>{online.length}</b> 台主机在线 · <b>{o?.monitors_up ?? 0}</b> 项服务正常 ·{" "}
            {firing > 0 ? <b style={{ color: "var(--red)" }}>{firing} 条告警触发中</b> : "没有正在触发的告警"}
          </p>
        </div>
        <div className="page-actions">
          <Link to="/hosts?new=1" className="btn">
            <Server size={14} />
            添加主机
          </Link>
          <Link to="/monitors?new=1" className="btn btn-primary">
            <Plus size={14} />
            新建监控
          </Link>
        </div>
      </div>

      <div className="stat-strip">
        <StatCard
          icon={<Server size={14} />}
          label="在线主机"
          value={online.length}
          unit={`/ ${hosts.length}`}
          visual={
            <div className="host-dots">
              {hosts.map((a) => (
                <span key={a.id} className={a.state.online ? "" : "off"} data-tip={a.name} />
              ))}
            </div>
          }
          foot={
            offline > 0 ? (
              <>
                <StatusIcon state="down" size={12} />
                {offline} 台离线
              </>
            ) : (
              "全部在线"
            )
          }
        />
        <StatCard
          icon={<Activity size={14} />}
          label="24 小时可用率"
          value={avgUptime < 0 ? "—" : (avgUptime * 100).toFixed(2)}
          unit={avgUptime < 0 ? undefined : "%"}
          visual={<Beats items={combineBeats(mons)} size={40} fill />}
          foot={`${o?.monitors_up ?? 0} / ${o?.monitors_total ?? 0} 项正常${down > 0 ? `，${down} 项故障` : ""}`}
        />
        <StatCard
          icon={<BellRing size={14} />}
          label="告警中"
          value={firing}
          valueColor={firing > 0 ? "var(--red)" : undefined}
          foot={events.length > 0 ? `最近一次 ${ago(events[0].started_at)}` : "近期没有告警"}
        />
        <StatCard
          icon={<Gauge size={14} />}
          label="实时带宽"
          value={bwValue}
          unit={bwUnit}
          visual={
            <div className="split-bar">
              <span style={{ width: `${inShare}%` }} />
              <span style={{ width: `${100 - inShare}%` }} />
            </div>
          }
          foot={`↓ ${rate(netIn)} · ↑ ${rate(netOut)}`}
        />
      </div>

      <div className="ov-grid">
        <Card
          title="主机"
          sub={`${online.length} 在线 · ${offline} 离线`}
          flush
          actions={
            <Link to="/hosts" className="btn btn-ghost btn-sm">
              全部
              <ArrowRight size={13} />
            </Link>
          }
        >
          {hosts.length === 0 ? (
            <Empty
              icon={<Server size={16} />}
              title="还没有接入主机"
              hint="添加主机会生成一条安装命令，在目标服务器上执行即可接入"
              action={
                <Link to="/hosts?new=1" className="btn btn-primary">
                  添加主机
                </Link>
              }
            />
          ) : (
            hosts.slice(0, 8).map((a) => <HostRow key={a.id} agent={a} history={live.history[a.id] ?? []} />)
          )}
        </Card>

        <div className="stack">
          <Card
            title="服务"
            sub="最近 40 次检查"
            flush
            actions={
              <Link to="/monitors" className="btn btn-ghost btn-sm">
                全部
                <ArrowRight size={13} />
              </Link>
            }
          >
            {mons.length === 0 ? (
              <Empty icon={<Activity size={16} />} title="暂无监控项" hint="HTTP / TCP / Ping / DNS / 证书 / 心跳" />
            ) : (
              mons.slice(0, 6).map((m) => {
                const status = live.monitors[m.id] ?? m.status;
                return (
                  <Link key={m.id} to={`/monitors?q=${encodeURIComponent(m.name)}`} className="lrow mon-mini">
                    <div className="lrow-title">
                      <StatusIcon state={monitorKind(m, status)} />
                      <span className="ellipsis">{m.name}</span>
                    </div>
                    <span className="lrow-meta">{uptimePct(m.uptime_24h)}</span>
                    <Beats items={beatsOf(m.recent)} size={40} fill />
                  </Link>
                );
              })
            )}
          </Card>
          <Card title="动态" sub="告警与恢复">
            <EventTimeline events={events} />
          </Card>
        </div>
      </div>

      <div className="footnote">
        <ShieldCheck size={14} />
        Agent 只上报数据、执行固定类型的探测，没有任何远程命令或终端入口。
      </div>
    </div>
  );
}

function HostRow({ agent, history }: { agent: Agent; history: number[] }) {
  const l = agent.state.latest;
  const info = agent.host_info;
  return (
    <Link to={`/hosts/${agent.id}`} className="lrow host-row">
      <div style={{ minWidth: 0 }}>
        <div className="lrow-title">
          <StatusIcon state={agent.state.online ? "up" : "offline"} />
          <span className="ellipsis">{agent.name}</span>
        </div>
        <div className="lrow-sub ellipsis">
          {agent.group ? `${agent.group} · ` : ""}
          {info.platform || "未知系统"}
        </div>
      </div>
      <div className="meters hide-sm">
        <Progress label="CPU" value={l?.cpu ?? 0} />
        <Progress label="MEM" value={pct(l?.mem_used, info.mem_total)} />
        <Progress label="DISK" value={pct(l?.disk_used, info.disk_total)} />
      </div>
      <div className="hide-sm">
        <Sparkline values={history} max={100} width={88} />
      </div>
      <div className="lrow-meta">
        <div>↓ {rate(l?.net_in)}</div>
        <div className="muted">↑ {rate(l?.net_out)}</div>
      </div>
    </Link>
  );
}

export function EventTimeline({ events }: { events: AlertEvent[] }) {
  if (events.length === 0) {
    return <Empty icon={<BellRing size={16} />} title="一切安静" hint="还没有告警事件" />;
  }
  return (
    <div className="timeline">
      {events.map((e) => (
        <div className="tl-item" key={e.id}>
          <div className="tl-icon">
            <StatusIcon state={e.state === "firing" ? "down" : "up"} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="tl-title">{e.message}</div>
            <div className="tl-meta">
              {e.rule_name} · {ago(e.started_at)}
              {e.state === "resolved" && ` · 已恢复`}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
