import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Clock,
  Cpu,
  Globe2,
  KeyRound,
  LayoutGrid,
  List,
  Plus,
  Server,
  Terminal,
} from "lucide-react";
import { useCallback, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import type { Agent, AgentCredentials, Monitor } from "../api/types";
import { useToast } from "../components/feedback/Toast";
import { HostCard } from "../components/HostCard";
import { CopyBox } from "../components/ui/CopyBox";
import { pluginsSnippet, trustOfficialCommand } from "../lib/plugins";
import { Empty } from "../components/ui/Empty";
import { Field, FieldBlock, Segmented, type SegmentOption } from "../components/ui/Field";
import { HostRegion, hostRegion } from "../components/ui/Flag";
import { OsIcon } from "../components/ui/Glyphs";
import { ListGroup } from "../components/ui/ListGroup";
import { Modal } from "../components/ui/Modal";
import { Progress } from "../components/ui/Progress";
import { SearchInput } from "../components/ui/SearchInput";
import { StatusIcon } from "../components/ui/StatusIcon";
import { Switch } from "../components/ui/Switch";
import { useApi } from "../hooks/useApi";
import { mergeAgents, useLive } from "../hooks/useLive";
import { ago, duration, pct, rate } from "../lib/format";
import { monitorKind } from "../lib/status";
import { t } from "../i18n";
import { tx } from "../i18n/tx";

type View = "list" | "grid";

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
    if (mem >= 90) out.push({ tone: "red", text: t("内存 {0}%", mem.toFixed(0)) });
    else if (mem >= 80) out.push({ tone: "amber", text: t("内存 {0}%", mem.toFixed(0)) });
    if (disk >= 85) out.push({ tone: "amber", text: t("磁盘 {0}%", disk.toFixed(0)) });
  }
  const failing = mons.filter((m) => m.executor === a.id && monitorKind(m, m.status) === "down").length;
  if (failing > 0) out.push({ tone: "red", text: t("{0} 项探测失败", failing) });
  return out;
}

export function HostsPage() {
  const live = useLive();
  const agents = useApi<Agent[]>("/api/agents", 30000);
  const monitors = useApi<Monitor[]>("/api/monitors", 30000);
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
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
  const list = all.filter((a) => needle === "" || matches(a, needle));
  const onlineList = list.filter((a) => a.state.online);
  const offlineList = list.filter((a) => !a.state.online);

  const groups = new Map<string, Agent[]>();
  for (const a of list) {
    const key = a.group || t("未分组");
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }

  const rows = (items: Agent[]) => (
    <div className="hl-card">
      {items.map((a) => (
        <HostListRow key={a.id} agent={a} issues={hostIssues(a, mons)} />
      ))}
    </div>
  );

  return (
    <div className="page page-wide">
      <div className="page-head page-head-row">
        <div>
          <h1 className="page-title">{t("主机")}</h1>
          <p className="page-sub">{tx("共 {0} 台，{1} 台在线", <b>{all.length}</b>, <b>{onlineCount}</b>)}</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
            <Plus size={14} />
            {t("添加主机")}
          </button>
        </div>
      </div>

      {all.length > 0 && (
        <div className="toolbar toolbar-row">
          <SearchInput value={query} onChange={setQuery} placeholder={t("搜索名称、分组、系统、IP…")} />
          <span className="spacer" />
          <Segmented
            value={view}
            onChange={setView}
            options={[
              { value: "list", icon: <List size={14} />, title: t("列表") },
              { value: "grid", icon: <LayoutGrid size={14} />, title: t("卡片") },
            ]}
          />
        </div>
      )}

      {all.length === 0 && !agents.loading && (
        <div className="card">
          <Empty
            icon={<Server size={16} />}
            title={t("还没有接入主机")}
            hint={t("添加后会生成安装命令，Linux 和 Windows 都可以一键安装。Agent 只主动外连，不需要开放端口。")}
            action={
              <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                {t("添加主机")}
              </button>
            }
          />
        </div>
      )}

      {all.length > 0 && list.length === 0 && (
        <div className="card">
          <Empty icon={<Server size={16} />} title={t("没有匹配的主机")} hint={t("换个关键字试试")} />
        </div>
      )}

      {list.length > 0 && view === "list" && (
        <div className="host-groups">
          {onlineList.length > 0 && (
            <ListGroup title={t("在线")} count={onlineList.length} icon={<StatusIcon state="up" size={13} />}>
              {rows(onlineList)}
            </ListGroup>
          )}
          {offlineList.length > 0 && (
            <ListGroup title={t("离线")} count={offlineList.length} icon={<StatusIcon state="offline" size={13} />}>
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

function HostListRow({ agent, issues }: { agent: Agent; issues: Issue[] }) {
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
          {(agent.group || hostRegion(agent)) && (
            <span>
              <HostRegion agent={agent} />
            </span>
          )}
          <span>
            {info.platform.replace(/^Microsoft\s+/, "") || t("未知系统")} · {info.arch}
          </span>
          <span className="hide-md">
            <Cpu size={12} />
            {t("{0} 核", info.cpu_cores)}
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
          <span className="hl-net">
            <span className="flow">
              <ArrowDown size={12} />
              {rate(l.net_in)}
            </span>
            <span className="flow out">
              <ArrowUp size={12} />
              {rate(l.net_out)}
            </span>
            <span className="flow hl-net-up">
              <Clock size={12} />
              {duration(l.uptime)}
            </span>
          </span>
          <span className="hl-time hide-sm">{duration(l.uptime)}</span>
        </>
      ) : (
        <span className="hl-offline">{t("最后在线 {0}", ago(s.last_seen || agent.last_seen_at))}</span>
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
  const [os, setOs] = useState<InstallOs>("linux");
  const [creds, setCreds] = useState<AgentCredentials | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const close = () => {
    setCreds(null);
    setName("");
    setGroup("");
    setOs("linux");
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
      toast(t("已创建主机 {0}", result.agent.name));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      crumb={t("主机")}
      title={creds ? t("安装 Agent") : t("添加主机")}
      onClose={close}
      onSubmit={creds ? undefined : submit}
      footer={
        creds ? (
          <button type="button" className="btn btn-primary" onClick={close}>
            {t("完成")}
          </button>
        ) : (
          <>
            <button type="button" className="btn" onClick={close}>
              {t("取消")}
            </button>
            <button type="button" className="btn btn-primary" onClick={submit} disabled={!name.trim() || busy}>
              {busy ? t("创建中…") : t("创建并生成安装命令")}
            </button>
          </>
        )
      }
    >
      {creds ? (
        <Credentials creds={creds} os={os} />
      ) : (
        <div className="form">
          <FieldBlock label={t("系统")} hint={installOsHint(os)} full>
            <Segmented value={os} onChange={setOs} options={installOsOptions} fill />
          </FieldBlock>
          <Field label={t("名称")} hint={t("在面板中显示，之后可以修改")}>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="hk-01"
              autoFocus
            />
          </Field>
          <Field label={t("分组")} hint={t("可选，例如地区或用途")}>
            <input
              className="input"
              list="host-groups"
              value={group}
              onChange={(e) => setGroup(e.target.value)}
              placeholder={t("香港")}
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

export type InstallOs = "linux" | "windows" | "other";

const installOsOptions: SegmentOption<InstallOs>[] = [
  { value: "linux", label: "Linux", icon: <OsIcon os="linux" platform="" size={14} /> },
  { value: "windows", label: "Windows", icon: <OsIcon os="windows" platform="" size={14} /> },
  { value: "other", label: t("其他"), icon: <Terminal size={14} />, title: "macOS / FreeBSD" },
];

function installOsHint(os: InstallOs): string {
  if (os === "windows") return t("Windows 10 / Server 2016 及以上，生成 PowerShell 安装命令");
  if (os === "other") return t("macOS、FreeBSD 等没有安装脚本，生成配置文件后手动运行");
  return t("amd64、arm64、armv7、386，需要 systemd");
}

// installOsOf maps the OS an agent reported to the installer to show.
export function installOsOf(os: string): InstallOs {
  if (os === "windows") return "windows";
  if (os === "" || os === "linux") return "linux";
  return "other";
}

export function Credentials({ creds, os = "linux" }: { creds: AgentCredentials; os?: InstallOs }) {
  const [tab, setTab] = useState<CredTab>(os === "other" ? "manual" : "install");
  const [deepFiles, setDeepFiles] = useState(false);
  const [deepProcs, setDeepProcs] = useState(false);
  const [plugins, setPlugins] = useState(false);
  const [official, setOfficial] = useState(false);
  const [docker, setDocker] = useState(false);
  const windows = os === "windows";
  const linux = os === "linux";
  const flags = windows
    ? [deepProcs && "-DeepProcesses", plugins && !official && "-Plugins", official && "-TrustOfficial"].filter(Boolean)
    : [
        deepFiles && "--deep-files /var/log,/var/cache",
        deepProcs && "--deep-processes",
        plugins && !official && "--plugins",
        official && "--trust-official",
        docker && linux && "--docker",
      ].filter(Boolean);
  const install = [windows ? creds.install_windows : creds.install, ...flags].join(" ");
  const files = deepFiles && !windows;
  const deepYaml = [
    (files || deepProcs) && "deep:",
    files && "  files:\n    enabled: true\n    allow_paths:\n      - /var/log\n      - /var/cache",
    deepProcs && "  processes:\n    enabled: true",
    plugins && pluginsSnippet,
  ]
    .filter(Boolean)
    .join("\n");
  const config = deepYaml ? `${creds.config}${deepYaml}\n` : creds.config;
  const manualHint =
    os === "windows"
      ? t("写入 C:\\ProgramData\\acagent\\config.yaml 后重启 acagent 服务。")
      : os === "other"
        ? t("从 Release 下载对应平台的压缩包，把下面的内容保存为配置文件，然后运行 acagent -config <配置文件>。")
        : t("写入 /etc/acagent/config.yaml 后重启 acagent 服务。");
  return (
    <div className="stack">
      <div className="notice">
        <KeyRound size={14} />
        <span>{t("Token 只显示这一次，关闭后无法再次查看。丢失可以在主机详情页重置。")}</span>
      </div>
      {os !== "other" && (
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "install", label: t("一键安装") },
            { value: "manual", label: t("手动配置") },
          ]}
        />
      )}
      {tab === "install" ? (
        <>
          <p className="text-2 small">
            {windows
              ? t(
                  "在目标服务器上以管理员身份打开 PowerShell 执行，会安装二进制、写入配置并注册为开机自启的 Windows 服务。",
                )
              : t("在目标服务器上以 root 执行，会安装二进制、写入配置并注册 systemd 服务。")}
          </p>
          <CopyBox text={install} prompt={windows ? "PS>" : "$"} />
        </>
      ) : (
        <>
          <p className="text-2 small">{manualHint}</p>
          <CopyBox text={config} />
          {official && (
            <>
              <p className="text-2 small">{t("然后执行下面的命令信任官方插件：")}</p>
              <CopyBox
                text={windows ? "acagent plugin trust --official" : trustOfficialCommand}
                prompt={windows ? "PS>" : "$"}
              />
            </>
          )}
        </>
      )}
      {!windows && (
        <Switch
          checked={deepFiles}
          onChange={setDeepFiles}
          label={t("开启文件统计")}
          hint={t("允许统计 /var/log 和 /var/cache 的大小，只读取元数据")}
        />
      )}
      <Switch
        checked={deepProcs}
        onChange={setDeepProcs}
        label={t("开启进程监控")}
        hint={t("上报进程列表用于白名单比对，不上报命令行")}
      />
      <Switch
        checked={plugins}
        onChange={(v) => {
          setPlugins(v);
          if (!v) {
            setOfficial(false);
            setDocker(false);
          }
        }}
        label={t("开启插件")}
        hint={t("接受面板下发的插件，插件的配置都在面板里填写。每个插件仍要在主机上信任后才会运行")}
      />
      {plugins && (
        <Switch
          checked={official}
          onChange={setOfficial}
          label={t("信任官方插件")}
          hint={t("AxT-Team 签名的插件和它们的更新直接运行，不用逐个信任；第三方插件仍要逐个信任")}
        />
      )}
      {plugins && linux && (
        <Switch
          checked={docker}
          onChange={setDocker}
          label={t("允许插件访问 Docker")}
          hint={t("把 Agent 加入 docker 组，Docker 监控插件需要。docker 组能控制 Docker，相当于这台主机的 root 权限")}
        />
      )}
    </div>
  );
}
