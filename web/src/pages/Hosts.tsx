import { ArrowDown, ArrowUp, ChevronRight, Cpu, Globe2, KeyRound, LayoutGrid, List, Plus, Server } from "lucide-react";
import { useCallback, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import type { Agent, AgentCredentials, Monitor } from "../api/types";
import { useToast } from "../components/feedback/Toast";
import { HostCard } from "../components/HostCard";
import { CopyBox } from "../components/ui/CopyBox";
import { Empty } from "../components/ui/Empty";
import { Field, Segmented } from "../components/ui/Field";
import { Flag } from "../components/ui/Flag";
import { OsIcon } from "../components/ui/Glyphs";
import { ListGroup } from "../components/ui/ListGroup";
import { Modal } from "../components/ui/Modal";
import { Progress } from "../components/ui/Progress";
import { SearchInput } from "../components/ui/SearchInput";
import { Sparkline } from "../components/ui/Sparkline";
import { StatusIcon } from "../components/ui/StatusIcon";
import { Switch } from "../components/ui/Switch";
import { useApi } from "../hooks/useApi";
import { mergeAgents, useLive } from "../hooks/useLive";
import { ago, duration, pct, rate } from "../lib/format";
import { monitorKind } from "../lib/status";

type View = "list" | "grid";
type Filter = "all" | "online" | "offline";

const VIEW_KEY = "acagent.hosts.view";

function matches(a: Agent, needle: string): boolean {
  const hay = [a.name, a.group, a.host_info.platform, a.host_info.hostname, a.note, a.remote_ip]
    .join(" ")
    .toLowerCase();
  return hay.includes(needle);
}

interface Issue {
  tone: "red" | "amber";
  text: string;
}

function hostIssues(a: Agent, mons: Monitor[]): Issue[] {
  const out: Issue[] = [];
  const l = a.state.latest;
  if (a.state.online && l) {
    const mem = pct(l.mem_used, a.host_info.mem_total);
    const disk = pct(l.disk_used, a.host_info.disk_total);
    if (l.cpu >= 90) out.push({ tone: "red", text: `CPU ${l.cpu.toFixed(0)}%` });
    if (mem >= 90) out.push({ tone: "red", text: `内存 ${mem.toFixed(0)}%` });
    else if (mem >= 80) out.push({ tone: "amber", text: `内存 ${mem.toFixed(0)}%` });
    if (disk >= 85) out.push({ tone: "amber", text: `磁盘 ${disk.toFixed(0)}%` });
  }
  const failing = mons.filter((m) => m.executor === a.id && monitorKind(m, m.status) === "down").length;
  if (failing > 0) out.push({ tone: "red", text: `${failing} 项探测失败` });
  return out;
}

export function HostsPage() {
  const live = useLive();
  const agents = useApi<Agent[]>("/api/agents", 30000);
  const monitors = useApi<Monitor[]>("/api/monitors", 30000);
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [view, setViewState] = useState<View>(() => (localStorage.getItem(VIEW_KEY) as View) || "list");
  const creating = params.get("new") === "1";
  const all = mergeAgents(agents.data, live);
  const mons = (monitors.data ?? []).map((m) => ({ ...m, status: live.monitors[m.id] ?? m.status }));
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
    if (filter === "online" && !a.state.online) return false;
    if (filter === "offline" && a.state.online) return false;
    return needle === "" || matches(a, needle);
  });
  const onlineList = list.filter((a) => a.state.online);
  const offlineList = list.filter((a) => !a.state.online);

  const groups = new Map<string, Agent[]>();
  for (const a of list) {
    const key = a.group || "未分组";
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }

  const rows = (items: Agent[]) => (
    <div className="hl-card">
      {items.map((a) => (
        <HostListRow key={a.id} agent={a} issues={hostIssues(a, mons)} history={live.history[a.id] ?? []} />
      ))}
    </div>
  );

  return (
    <div className="page page-wide">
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
          <SearchInput value={query} onChange={setQuery} placeholder="搜索名称、分组、系统、IP…" />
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

      {all.length === 0 && !agents.loading && (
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
        <div className="host-groups">
          {onlineList.length > 0 && (
            <ListGroup title="在线" count={onlineList.length} icon={<StatusIcon state="up" size={13} />}>
              {rows(onlineList)}
            </ListGroup>
          )}
          {offlineList.length > 0 && (
            <ListGroup title="离线" count={offlineList.length} icon={<StatusIcon state="offline" size={13} />}>
              {rows(offlineList)}
            </ListGroup>
          )}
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

function HostListRow({ agent, issues, history }: { agent: Agent; issues: Issue[]; history: number[] }) {
  const s = agent.state;
  const l = s.latest;
  const info = agent.host_info;
  return (
    <Link to={`/hosts/${agent.id}`} className={`hl-row ${s.online ? "" : "off"}`}>
      <span className="hl-tile">
        <OsIcon os={info.os} platform={info.platform} size={22} />
        <i className={`hl-dot ${s.online ? "on" : ""}`} />
      </span>

      <span className="hl-main">
        <span className="hl-name">
          <span className="ellipsis">{agent.name}</span>
          {issues.map((i) => (
            <span key={i.text} className={`hbadge ${i.tone}`}>
              {i.text}
            </span>
          ))}
        </span>
        <span className="hl-sub">
          {agent.group && (
            <span>
              <Flag region={agent.group} size={11} />
              {agent.group}
            </span>
          )}
          <span>
            {info.platform.replace(/^Microsoft\s+/, "") || "未知系统"} · {info.arch}
          </span>
          <span className="hide-md">
            <Cpu size={12} />
            {info.cpu_cores} 核
          </span>
          {agent.remote_ip && (
            <span className="hide-md mono">
              <Globe2 size={12} />
              {agent.remote_ip}
            </span>
          )}
        </span>
      </span>

      {s.online && l ? (
        <>
          <span className="hl-meters hide-sm">
            <Progress label="CPU" value={l.cpu} />
            <Progress label="MEM" value={pct(l.mem_used, info.mem_total)} />
            <Progress label="DISK" value={pct(l.disk_used, info.disk_total)} />
          </span>
          <span className="hl-spark hide-sm">
            <Sparkline values={history} max={100} width={96} height={26} />
          </span>
          <span className="hl-net">
            <span className="flow">
              <ArrowDown size={12} />
              {rate(l.net_in)}
            </span>
            <span className="flow out">
              <ArrowUp size={12} />
              {rate(l.net_out)}
            </span>
          </span>
          <span className="hl-time hide-sm">{duration(l.uptime)}</span>
        </>
      ) : (
        <span className="hl-offline">最后在线 {ago(s.last_seen || agent.last_seen_at)}</span>
      )}

      <ChevronRight size={16} className="hl-go" />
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
  const [deepFiles, setDeepFiles] = useState(false);
  const [deepProcs, setDeepProcs] = useState(false);
  const flags = [deepFiles && "--deep-files /var/log,/var/cache", deepProcs && "--deep-processes"].filter(Boolean);
  const install = [creds.install, ...flags].join(" ");
  const deepYaml = [
    (deepFiles || deepProcs) && "deep:",
    deepFiles && "  files:\n    enabled: true\n    allow_paths:\n      - /var/log\n      - /var/cache",
    deepProcs && "  processes:\n    enabled: true",
  ]
    .filter(Boolean)
    .join("\n");
  const config = deepYaml ? `${creds.config}${deepYaml}\n` : creds.config;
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
          <CopyBox text={install} prompt />
        </>
      ) : (
        <>
          <p className="text-2 small">写入 /etc/acagent/config.yaml 后重启 acagent 服务。</p>
          <CopyBox text={config} />
        </>
      )}
      <Switch
        checked={deepFiles}
        onChange={setDeepFiles}
        label="开启文件统计"
        hint="允许统计 /var/log 和 /var/cache 的大小，只读取元数据"
      />
      <Switch
        checked={deepProcs}
        onChange={setDeepProcs}
        label="开启进程监控"
        hint="上报进程列表用于白名单比对，不上报命令行"
      />
    </div>
  );
}
