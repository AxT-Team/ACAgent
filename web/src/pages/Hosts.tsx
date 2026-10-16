import { ChevronRight, KeyRound, LayoutGrid, List, Plus, Server } from "lucide-react";
import { useCallback, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import type { Agent, AgentCredentials } from "../api/types";
import { useToast } from "../components/feedback/Toast";
import { HostCard } from "../components/HostCard";
import { CopyBox } from "../components/ui/CopyBox";
import { Empty } from "../components/ui/Empty";
import { Field, Segmented } from "../components/ui/Field";
import { ListGroup } from "../components/ui/ListGroup";
import { Modal } from "../components/ui/Modal";
import { Progress } from "../components/ui/Progress";
import { SearchInput } from "../components/ui/SearchInput";
import { Sparkline } from "../components/ui/Sparkline";
import { StatusIcon } from "../components/ui/StatusIcon";
import { useApi } from "../hooks/useApi";
import { mergeAgents, useLive } from "../hooks/useLive";
import { ago, duration, pct, rate } from "../lib/format";

type View = "list" | "grid";
type Filter = "all" | "online" | "offline";

const VIEW_KEY = "acagent.hosts.view";

function matches(a: Agent, needle: string): boolean {
  const hay = [a.name, a.group, a.host_info.platform, a.host_info.hostname, a.note].join(" ").toLowerCase();
  return hay.includes(needle);
}

export function HostsPage() {
  const live = useLive();
  const agents = useApi<Agent[]>("/api/agents", 30000);
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [view, setViewState] = useState<View>(() => (localStorage.getItem(VIEW_KEY) as View) || "list");
  const creating = params.get("new") === "1";
  const all = mergeAgents(agents.data, live);
  const onlineCount = all.filter((a) => a.state.online).length;

  const setView = (v: View) => {
    localStorage.setItem(VIEW_KEY, v);
    setViewState(v);
  };
  const setCreating = useCallback(
    (open: boolean) => setParams(open ? { new: "1" } : {}, { replace: true }),
    [setParams],
  );

  const needle = query.trim().toLowerCase();
  const list = all.filter((a) => {
    if (filter === "online" && !a.state.online) {
      return false;
    }
    if (filter === "offline" && a.state.online) {
      return false;
    }
    return needle === "" || matches(a, needle);
  });

  const groups = new Map<string, Agent[]>();
  for (const a of list) {
    const key = a.group || "未分组";
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">主机</h1>
          <p className="page-sub">
            共 <b>{all.length}</b> 台，<b>{onlineCount}</b> 台在线。点击主机查看实时指标和历史曲线。
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
            <Plus size={14} />
            添加主机
          </button>
        </div>
      </div>

      {all.length > 0 && (
        <div className="toolbar">
          <SearchInput value={query} onChange={setQuery} placeholder="搜索名称、分组、系统…" />
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "全部", count: all.length },
              { value: "online", label: "在线", count: onlineCount },
              { value: "offline", label: "离线", count: all.length - onlineCount },
            ]}
          />
          <span className="spacer" />
          <Segmented
            value={view}
            onChange={setView}
            options={[
              { value: "list", icon: <List size={14} />, title: "列表" },
              { value: "grid", icon: <LayoutGrid size={14} />, title: "卡片" },
            ]}
          />
        </div>
      )}

      {all.length === 0 && (
        <div className="card">
          <Empty
            icon={<Server size={16} />}
            title="还没有接入主机"
            hint="添加后会生成一条安装命令，在目标服务器上以 root 执行即可。Agent 只主动外连，不需要开放端口。"
            action={
              <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                添加主机
              </button>
            }
          />
        </div>
      )}

      {all.length > 0 && list.length === 0 && (
        <div className="card">
          <Empty icon={<Server size={16} />} title="没有匹配的主机" hint="换个关键字或筛选条件试试" />
        </div>
      )}

      {list.length > 0 && view === "list" && (
        <div className="list-card">
          {[...groups.entries()].map(([name, items]) => (
            <ListGroup key={name} title={name} count={items.length}>
              {items.map((a) => (
                <HostListRow key={a.id} agent={a} history={live.history[a.id] ?? []} />
              ))}
            </ListGroup>
          ))}
        </div>
      )}

      {list.length > 0 &&
        view === "grid" &&
        [...groups.entries()].map(([name, items]) => (
          <section key={name} style={{ marginBottom: 28 }}>
            <div className="section-head" style={{ marginTop: 0 }}>
              <div className="section-title">
                {name}
                <span className="muted">{items.length}</span>
              </div>
            </div>
            <div className="grid grid-3">
              {items.map((a) => (
                <HostCard key={a.id} agent={a} history={live.history[a.id] ?? []} />
              ))}
            </div>
          </section>
        ))}

      <CreateHostModal
        open={creating}
        groups={[...new Set(all.map((a) => a.group).filter(Boolean))]}
        onClose={() => setCreating(false)}
        onCreated={() => void agents.reload()}
      />
    </div>
  );
}

function HostListRow({ agent, history }: { agent: Agent; history: number[] }) {
  const s = agent.state;
  const l = s.latest;
  const info = agent.host_info;
  return (
    <Link to={`/hosts/${agent.id}`} className="lrow host-list-row">
      <div style={{ minWidth: 0 }}>
        <div className="lrow-title">
          <StatusIcon state={s.online ? "up" : "offline"} />
          <span className="ellipsis">{agent.name}</span>
        </div>
        <div className="lrow-sub ellipsis">
          {info.platform || "未知系统"} · {info.arch} · {info.cpu_cores} 核
        </div>
      </div>
      <div className="small hide-sm">
        {s.online ? (
          <>
            <div className="text-2">运行 {duration(l?.uptime)}</div>
            <div className="muted mono">{s.rtt_ms ? `RTT ${s.rtt_ms} ms` : "-"}</div>
          </>
        ) : (
          <>
            <div style={{ color: "var(--red)" }}>离线</div>
            <div className="muted">{ago(s.last_seen || agent.last_seen_at)}</div>
          </>
        )}
      </div>
      <div className="row hide-sm" style={{ gap: 14 }}>
        <div style={{ flex: 1 }}>
          <Progress label="CPU" value={l?.cpu ?? 0} />
        </div>
        <div style={{ flex: 1 }}>
          <Progress label="MEM" value={pct(l?.mem_used, info.mem_total)} />
        </div>
        <div style={{ flex: 1 }}>
          <Progress label="DISK" value={pct(l?.disk_used, info.disk_total)} />
        </div>
      </div>
      <div className="hide-sm">
        <Sparkline values={history} max={100} width={88} />
      </div>
      <div className="lrow-meta">
        <div>↓ {rate(l?.net_in)}</div>
        <div className="muted">↑ {rate(l?.net_out)}</div>
      </div>
      <div className="lrow-meta">
        <ChevronRight size={15} className="muted" />
      </div>
    </Link>
  );
}

interface CreateHostModalProps {
  open: boolean;
  groups: string[];
  onClose: () => void;
  onCreated: () => void;
}

function CreateHostModal({ open, groups, onClose, onCreated }: CreateHostModalProps) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [group, setGroup] = useState("");
  const [creds, setCreds] = useState<AgentCredentials | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const close = () => {
    setCreds(null);
    setName("");
    setGroup("");
    setError("");
    onClose();
  };

  const submit = async () => {
    if (!name.trim() || busy) {
      return;
    }
    setBusy(true);
    try {
      const result = await api.post<AgentCredentials>("/api/agents", { name, group });
      setCreds(result);
      onCreated();
      toast(`已创建主机 ${result.agent.name}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      crumb="主机"
      title={creds ? "安装 Agent" : "添加主机"}
      onClose={close}
      onSubmit={creds ? undefined : submit}
      footer={
        creds ? (
          <button type="button" className="btn btn-primary" onClick={close}>
            完成
          </button>
        ) : (
          <>
            <button type="button" className="btn" onClick={close}>
              取消
            </button>
            <button type="button" className="btn btn-primary" onClick={submit} disabled={!name.trim() || busy}>
              {busy ? "创建中…" : "创建并生成安装命令"}
            </button>
          </>
        )
      }
    >
      {creds ? (
        <Credentials creds={creds} />
      ) : (
        <div className="form">
          <Field label="名称" hint="在面板中显示，之后可以修改">
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="hk-01"
              autoFocus
            />
          </Field>
          <Field label="分组" hint="可选，例如地区或用途">
            <input
              className="input"
              list="host-groups"
              value={group}
              onChange={(e) => setGroup(e.target.value)}
              placeholder="香港"
            />
            <datalist id="host-groups">
              {groups.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </Field>
          {error && <div className="error-text full">{error}</div>}
        </div>
      )}
    </Modal>
  );
}

type CredTab = "install" | "manual";

export function Credentials({ creds }: { creds: AgentCredentials }) {
  const [tab, setTab] = useState<CredTab>("install");
  return (
    <div className="stack">
      <div className="notice">
        <KeyRound size={14} />
        <span>Token 只显示这一次，关闭后无法再次查看。丢失可以在主机详情页重置。</span>
      </div>
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: "install", label: "一键安装" },
          { value: "manual", label: "手动配置" },
        ]}
      />
      {tab === "install" ? (
        <>
          <p className="text-2 small">在目标服务器上以 root 执行，会安装二进制、写入配置并注册 systemd 服务。</p>
          <CopyBox text={creds.install} prompt />
        </>
      ) : (
        <>
          <p className="text-2 small">写入 /etc/acagent/config.yaml 后重启 acagent 服务。</p>
          <CopyBox text={creds.config} />
        </>
      )}
    </div>
  );
}
