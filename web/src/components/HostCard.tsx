import { ArrowDown, ArrowUp, Clock, Cpu } from "lucide-react";
import { Link } from "react-router-dom";
import type { Agent } from "../api/types";
import { duration, pct, rate } from "../lib/format";
import { OnlineBadge } from "./ui/Badge";
import { Progress } from "./ui/Progress";

export function HostCard({ agent }: { agent: Agent }) {
  const l = agent.state.latest;
  const info = agent.host_info;
  const online = agent.state.online;
  return (
    <Link to={`/hosts/${agent.id}`} className={`card host-card ${online ? "" : "offline"}`}>
      <div className="row between" style={{ alignItems: "flex-start" }}>
        <div style={{ minWidth: 0 }}>
          <div className="row">
            <span className="host-name ellipsis">{agent.name}</span>
            {agent.group && <span className="chip">{agent.group}</span>}
          </div>
          <div className="small muted ellipsis" style={{ marginTop: 4 }}>
            {info.platform || "等待 Agent 首次连接"} {info.arch && `· ${info.arch}`}
          </div>
        </div>
        <OnlineBadge online={online} />
      </div>

      <div className="host-meters">
        <Progress label="CPU" value={l?.cpu ?? 0} />
        <Progress label="MEM" value={pct(l?.mem_used, info.mem_total)} />
        <Progress label="DISK" value={pct(l?.disk_used, info.disk_total)} />
      </div>

      <div className="host-foot">
        <span>
          <ArrowDown size={12} /> {rate(l?.net_in)}
        </span>
        <span>
          <ArrowUp size={12} /> {rate(l?.net_out)}
        </span>
        <span>
          <Cpu size={12} /> {l ? l.load1.toFixed(2) : "-"}
        </span>
        <span style={{ marginLeft: "auto" }}>
          <Clock size={12} /> {duration(l?.uptime)}
        </span>
      </div>
    </Link>
  );
}
