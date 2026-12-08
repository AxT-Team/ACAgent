import { ArrowDown, ArrowUp } from "lucide-react";
import { Link } from "react-router-dom";
import type { Agent } from "../api/types";
import { ago, duration, pct, rate } from "../lib/format";
import { Progress } from "./ui/Progress";
import { Sparkline } from "./ui/Sparkline";
import { StatusIcon } from "./ui/StatusIcon";
import { t } from "../i18n";

interface HostCardProps {
  agent: Agent;
  history: number[];
}

export function HostCard({ agent, history }: HostCardProps) {
  const state = agent.state;
  const latest = state.latest;
  const info = agent.host_info;
  const online = state.online;

  return (
    <Link to={`/hosts/${agent.id}`} className={`host-card ${online ? "" : "offline"}`}>
      <div className="row between" style={{ alignItems: "flex-start" }}>
        <div style={{ minWidth: 0 }}>
          <div className="lrow-title">
            <StatusIcon state={online ? "up" : "offline"} />
            <span className="ellipsis">{agent.name}</span>
          </div>
          <div className="lrow-sub ellipsis">
            {t("{0} · {1} · {2} 核", info.platform || t("未知系统"), info.arch, info.cpu_cores)}
          </div>
        </div>
        <Sparkline values={history} max={100} width={72} />
      </div>
      <div className="meters">
        <Progress label="CPU" value={latest?.cpu ?? 0} />
        <Progress label="MEM" value={pct(latest?.mem_used, info.mem_total)} />
        <Progress label="DISK" value={pct(latest?.disk_used, info.disk_total)} />
      </div>
      <div className="host-card-foot">
        <span>
          <ArrowDown size={12} />
          {rate(latest?.net_in)}
        </span>
        <span>
          <ArrowUp size={12} />
          {rate(latest?.net_out)}
        </span>
        <span className="spacer" />
        <span>{online ? duration(latest?.uptime) : ago(state.last_seen || agent.last_seen_at)}</span>
      </div>
    </Link>
  );
}
