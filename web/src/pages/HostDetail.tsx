import {
  ArrowLeft,
  ChevronRight,
  Cpu,
  FolderSearch,
  HardDrive,
  KeyRound,
  MemoryStick,
  Pencil,
  ScanEye,
  Trash2,
  Wrench,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import type { Agent, AgentCredentials, FileWatch, MetricPoint, ProcessHost } from "../api/types";
import { ChartLegend, MetricChart, chartColors, type Series } from "../components/charts/MetricChart";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { Field, Segmented } from "../components/ui/Field";
import { HostRegion, hostRegion, regionCodes, regionName } from "../components/ui/Flag";
import { OsIcon } from "../components/ui/Glyphs";
import { Modal } from "../components/ui/Modal";
import { Progress, Track } from "../components/ui/Progress";
import { StatCard } from "../components/ui/StatCard";
import { StatusIcon } from "../components/ui/StatusIcon";
import { Switch } from "../components/ui/Switch";
import { useApi } from "../hooks/useApi";
import { useLive } from "../hooks/useLive";
import { fileStateKind, filesSnippet, processesSnippet } from "../lib/deep";
import { ago, bytes, dateTime, duration, pct, rate, splitRate } from "../lib/format";
import { AgentMaintenance, Credentials, installOsOf, UninstallCommand } from "../components/Credentials";
import { t } from "../i18n";

type Range = "15m" | "1h" | "6h" | "24h" | "7d";

const ranges: { value: Range; label: string }[] = [
  { value: "15m", label: "15m" },
  { value: "1h", label: "1h" },
  { value: "6h", label: "6h" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
];

function ChartCard({ title, series, children }: { title: string; series: Series[]; children: React.ReactNode }) {
  return (
    <section className="chart-flat">
      <header className="chart-flat-head">
        <span className="chart-flat-title">{title}</span>
        <ChartLegend series={series} />
      </header>
      {children}
    </section>
  );
}

function compactRate(n: number | undefined): [string, string] {
  const [value, unit] = splitRate(n);
  const v = Number(value);
  return [v >= 100 ? Math.round(v).toString() : value, unit];
}

// sizeShort writes a capacity the way cloud consoles do: 8G, 512M, 1.5T.
function sizeShort(n: number | undefined): string {
  const g = (n ?? 0) / 1024 ** 3;
  if (g <= 0) {
    return "-";
  }
  if (g < 1) {
    return `${Math.round(g * 1024)}M`;
  }
  if (g >= 1024) {
    return `${+(g / 1024).toFixed(1)}T`;
  }
  return `${g < 10 ? Math.round(g * 2) / 2 : Math.round(g)}G`;
}

export function HostDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const toast = useToast();
  const live = useLive();
  const [range, setRange] = useState<Range>("1h");
  const agent = useApi<Agent>(`/api/agents/${id}`);
  const metrics = useApi<MetricPoint[]>(`/api/agents/${id}/metrics?range=${range}`, range === "15m" ? 5000 : 30000);
  const [editing, setEditing] = useState(false);
  const [creds, setCreds] = useState<AgentCredentials | null>(null);
  const [maintaining, setMaintaining] = useState(false);

  // Ask the agent for 1s reports while this page is open.
  useEffect(() => {
    const boost = () => void api.post(`/api/agents/${id}/boost`).catch(() => undefined);
    boost();
    const timer = window.setInterval(boost, 50000);
    return () => window.clearInterval(timer);
  }, [id]);

  const points = useMemo(() => metrics.data ?? [], [metrics.data]);
  const times = useMemo(() => points.map((p) => p.ts), [points]);
  const charts = useMemo(
    () => ({
      cpu: [{ label: "CPU", color: chartColors.accent, values: points.map((p) => p.cpu) }],
      mem: [
        { label: t("已用"), color: chartColors.primary, values: points.map((p) => p.mem_used) },
        { label: "Swap", color: chartColors.muted, values: points.map((p) => p.swap_used) },
      ],
      net: [
        { label: t("下行"), color: chartColors.primary, values: points.map((p) => p.net_in) },
        { label: t("上行"), color: chartColors.accent, values: points.map((p) => p.net_out) },
      ],
      io: [
        { label: t("读"), color: chartColors.primary, values: points.map((p) => p.disk_read) },
        { label: t("写"), color: chartColors.accent, values: points.map((p) => p.disk_write) },
      ],
      conn: [
        { label: "TCP", color: chartColors.primary, values: points.map((p) => p.tcp) },
        { label: "UDP", color: chartColors.accent, values: points.map((p) => p.udp) },
      ],
    }),
    [points],
  );

  const a = agent.data;
  if (!a) {
    return <div className="page page-wide muted">{agent.error ?? t("加载中…")}</div>;
  }
  const state = live.agents[a.id] ?? a.state;
  const l = state.latest;
  const info = a.host_info;
  const installOs = installOsOf(info?.os ?? "");
  const memPct = pct(l?.mem_used, info.mem_total);
  const diskPct = pct(l?.disk_used, info.disk_total);
  const [inValue, inUnit] = compactRate(l?.net_in);
  const [outValue, outUnit] = compactRate(l?.net_out);
  const netTotal = (l?.net_in ?? 0) + (l?.net_out ?? 0);
  const inShare = netTotal > 0 ? ((l?.net_in ?? 0) / netTotal) * 100 : 50;

  const rotate = async () => {
    const ok = await confirm({
      title: t("重置 Token"),
      message: t("旧 Token 会立即失效，该主机上的 Agent 会断开，需要用新的配置重新安装或更新。"),
      confirm: t("重置"),
      danger: true,
    });
    if (ok) {
      setCreds(await api.post<AgentCredentials>(`/api/agents/${id}/token`));
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: t("删除 {0}", a.name),
      message: (
        <div className="stack">
          <span>
            {t(
              "主机和它的全部历史数据都会被删除，此操作无法撤销。由这台主机执行的监控会被暂停，可以在编辑时改由其他主机或面板执行后重新启用。",
            )}
          </span>
          {installOs !== "other" && (
            <>
              <span>{t("在面板里删除主机不会卸载主机上的 Agent，删除后在主机上执行下面的命令卸载：")}</span>
              <UninstallCommand os={installOs} />
            </>
          )}
        </div>
      ),
      confirm: t("删除"),
      danger: true,
    });
    if (ok) {
      await api.del(`/api/agents/${id}`);
      toast(t("已删除 {0}", a.name));
      navigate("/hosts");
    }
  };

  return (
    <div className="page page-wide">
      <Link to="/hosts" className="back-link">
        <ArrowLeft size={13} />
        {t("主机")}
      </Link>
      <div className="detail-head">
        <div className="hd-ident">
          <span className={`hl-tile hd-tile ${state.online ? "" : "off"}`}>
            <OsIcon os={info.os} platform={info.platform} size={30} />
            <i className={`hl-dot ${state.online ? "on" : ""}`} />
          </span>
          <div style={{ minWidth: 0 }}>
            <h1 className="page-title ellipsis">{a.name}</h1>
            <div className="hd-meta">
              <span className={state.online ? "hi-ok" : "hi-bad"}>{state.online ? t("在线") : t("离线")}</span>
              {a.group || hostRegion(a) ? (
                <span className="fact-inline">
                  <HostRegion agent={a} />
                </span>
              ) : (
                <span>{t("未分组")}</span>
              )}
              <span>{[info.platform || info.os || "unknown", info.arch].filter(Boolean).join(" · ")}</span>
              {a.note && <span className="hd-note">{a.note}</span>}
            </div>
          </div>
        </div>
        <div className="page-actions admin-only">
          <button type="button" className="btn" onClick={() => setEditing(true)}>
            <Pencil size={13} />
            {t("编辑")}
          </button>
          <button type="button" className="btn" onClick={rotate}>
            <KeyRound size={13} />
            {t("重置 Token")}
          </button>
          <button type="button" className="btn" onClick={() => setMaintaining(true)}>
            <Wrench size={13} />
            {t("更新与卸载")}
          </button>
          <button type="button" className="btn btn-danger btn-icon" onClick={remove} title={t("删除主机")}>
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      <div className="stat-strip">
        <StatCard
          icon={<Cpu size={14} />}
          label="CPU"
          value={(l?.cpu ?? 0).toFixed(1)}
          unit="%"
          visual={<Track value={l?.cpu ?? 0} />}
          foot={t("{0} 核 · 1 分钟负载 {1}", info.cpu_cores, l ? l.load1.toFixed(2) : "-")}
        />
        <StatCard
          icon={<MemoryStick size={14} />}
          label={t("内存")}
          value={memPct.toFixed(1)}
          unit="%"
          visual={<Track value={memPct} />}
          foot={`${bytes(l?.mem_used)} / ${bytes(info.mem_total)}`}
        />
        <StatCard
          icon={<HardDrive size={14} />}
          label={t("磁盘")}
          value={diskPct.toFixed(1)}
          unit="%"
          visual={<Track value={diskPct} />}
          foot={`${bytes(l?.disk_used)} / ${bytes(info.disk_total)}`}
        />
        <StatCard
          className="stat-net"
          value={
            <span className="net-pair">
              <span className="net-dir">
                <span className="net-dir-label">
                  <i className="in" />
                  {t("下行")}
                  <span className="net-dir-unit">{inUnit}</span>
                </span>
                <span className="net-dir-value">
                  {inValue}
                  <span className="net-dir-unit">{inUnit}</span>
                </span>
              </span>
              <span className="net-dir">
                <span className="net-dir-label">
                  <i className="out" />
                  {t("上行")}
                  <span className="net-dir-unit">{outUnit}</span>
                </span>
                <span className="net-dir-value">
                  {outValue}
                  <span className="net-dir-unit">{outUnit}</span>
                </span>
              </span>
            </span>
          }
          visual={
            <div className="split-bar" data-tip={t("下行占 {0}%", inShare.toFixed(0))}>
              <span style={{ width: `${inShare}%` }} />
              <span style={{ width: `${100 - inShare}%` }} />
            </div>
          }
          foot={t("累计 ↓ {0} · ↑ {1}", bytes(l?.net_in_total), bytes(l?.net_out_total))}
        />
      </div>

      <div className="hd-body">
        <div className="hd-main">
          <div className="section-head hd-range-head">
            <div className="section-title">
              {t("历史指标")}
              <span className="muted">{points.length} points</span>
            </div>
            <Segmented options={ranges} value={range} onChange={setRange} />
          </div>
          <div className="chart-grid hd-charts">
            <ChartCard title={t("CPU 使用率")} series={charts.cpu}>
              <MetricChart times={times} max={100} format={(v) => `${v.toFixed(0)}%`} series={charts.cpu} />
            </ChartCard>
            <ChartCard title={t("内存")} series={charts.mem}>
              <MetricChart times={times} format={(v) => bytes(v, 0)} series={charts.mem} />
            </ChartCard>
            <ChartCard title={t("网络")} series={charts.net}>
              <MetricChart times={times} format={(v) => rate(v)} series={charts.net} />
            </ChartCard>
            <ChartCard title={t("磁盘 IO")} series={charts.io}>
              <MetricChart times={times} format={(v) => rate(v)} series={charts.io} />
            </ChartCard>
            <ChartCard title={t("连接数")} series={charts.conn}>
              <MetricChart times={times} format={(v) => v.toFixed(0)} series={charts.conn} />
            </ChartCard>
          </div>
        </div>
        <aside className="hd-side">
          <div className="section-head">
            <div className="section-title">{t("主机信息")}</div>
          </div>
          <section className="host-info" aria-label={t("主机信息")}>
            <div className="hi-spec">
              <div className="hi-spec-main">
                {[info.cpu_cores > 0 ? `${info.cpu_cores}C` : "", sizeShort(info.mem_total)].filter(Boolean).join(" ")}
                <span className="hi-spec-disk">{t("{0} 存储", sizeShort(info.disk_total))}</span>
              </div>
              <div className="hi-spec-sub ellipsis" title={info.cpu_model}>
                {[info.cpu_model, info.virtualization].filter(Boolean).join(" · ") || "-"}
              </div>
            </div>
            <dl className="hi-list">
              <dt>{t("最后上报")}</dt>
              <dd title={dateTime(state.last_seen || a.last_seen_at)}>{ago(state.last_seen || a.last_seen_at)}</dd>
              <dt>{t("已运行")}</dt>
              <dd title={info.boot_time ? t("启动于 {0}", dateTime(info.boot_time * 1000)) : undefined}>
                {duration(l?.uptime)}
              </dd>
              <dt>{t("进程")}</dt>
              <dd>{l ? l.procs : "-"}</dd>
              <dt>{t("负载")}</dt>
              <dd className="mono">
                {l ? `${l.load1.toFixed(2)}  ${l.load5.toFixed(2)}  ${l.load15.toFixed(2)}` : "-"}
              </dd>
              <dt>{t("内核")}</dt>
              <dd className="mono" title={info.kernel}>
                {info.kernel || "-"}
              </dd>
              <dt>{t("来源 IP")}</dt>
              <dd className="mono">{a.remote_ip || "-"}</dd>
              <dt>{t("入口")}</dt>
              <dd className="mono" title={state.endpoint || a.endpoint}>
                {(state.endpoint || a.endpoint || "-").replace(/^wss?:\/\//, "")}
              </dd>
              <dt>{t("延迟")}</dt>
              <dd className="mono">{state.rtt_ms > 0 ? `${state.rtt_ms} ms` : "-"}</dd>
              <dt>Agent</dt>
              <dd className="mono">{a.version || "-"}</dd>
            </dl>
          </section>
          {l && l.disks.length > 0 && (
            <section className="side-panel disk-panel" aria-label={t("分区")}>
              <header className="chart-flat-head">
                <span className="chart-flat-title">{t("分区")}</span>
                <span className="mono muted small">{t("{0} 个挂载点", l.disks.length)}</span>
              </header>
              <div className="disk-list">
                {l.disks.map((d) => (
                  <Progress
                    key={d.mountpoint}
                    label={d.mountpoint}
                    value={pct(d.used, d.total)}
                    detail={`${bytes(d.used)} / ${bytes(d.total)}`}
                  />
                ))}
              </div>
            </section>
          )}
        </aside>
      </div>

      <DeepSection agent={a} />

      {editing && (
        <EditHostModal
          agent={a}
          onClose={() => setEditing(false)}
          onSaved={() => {
            void agent.reload();
            toast(t("已保存"));
          }}
        />
      )}
      <Modal open={maintaining} crumb={a.name} title={t("更新与卸载")} onClose={() => setMaintaining(false)}>
        <AgentMaintenance os={installOs} />
      </Modal>
      <Modal open={creds !== null} crumb={a.name} title={t("新的安装凭据")} onClose={() => setCreds(null)}>
        {creds && <Credentials creds={creds} os={installOs} />}
      </Modal>
    </div>
  );
}

// DeepSection shows the optional deep monitoring items, which the host owner
// enables in the agent's local config file.
function DeepSection({ agent }: { agent: Agent }) {
  const features = agent.host_info.features;
  const watches = useApi<FileWatch[]>("/api/files", 30000);
  const procHosts = useApi<ProcessHost[]>("/api/processes/hosts", 30000);
  const files = (watches.data ?? []).flatMap((w) =>
    w.targets.filter((t) => t.agent_id === agent.id).map((t) => ({ watch: w, target: t })),
  );
  const proc = procHosts.data?.find((h) => h.agent_id === agent.id);

  const breaches = files.filter((f) => f.target.state === "breach").length;
  const totalBytes = files.reduce((s, f) => s + (f.target.last?.ok ? f.target.last.total_bytes : 0), 0);

  return (
    <>
      <div className="section-head">
        <div className="section-title">{t("深入监控")}</div>
        <span className="muted small">{t("由主机在 Agent 配置中开启，面板不能远程开启")}</span>
      </div>
      <div className="chart-grid">
        <DeepPanel
          icon={<FolderSearch size={15} />}
          title={t("文件统计")}
          on={!!features?.files}
          to={`/files?agent=${agent.id}`}
          snippet={filesSnippet}
        >
          <div className="deep-stats">
            <DeepStat label={t("监控项")} value={files.length} />
            <DeepStat label={t("超限")} value={breaches} bad={breaches > 0} />
            <DeepStat label={t("合计大小")} value={files.length ? bytes(totalBytes) : "—"} />
          </div>
          <div className="deep-note">
            <span className="muted">{t("允许统计")}</span>
            <span className="mono ellipsis">{(features?.file_roots ?? []).join("  ") || "—"}</span>
          </div>
          {files.length === 0 ? (
            <div className="deep-empty">{t("还没有作用于这台主机的文件监控")}</div>
          ) : (
            <div className="deep-rows">
              {files.slice(0, 5).map(({ watch, target }) => (
                <div key={watch.id} className="deep-row">
                  <StatusIcon state={fileStateKind[target.state]} />
                  <div className="deep-row-main">
                    <div className="ellipsis">{watch.name}</div>
                    <div className="mono muted ellipsis">{watch.path}</div>
                  </div>
                  <span className="mono deep-row-value">{target.last?.ok ? bytes(target.last.total_bytes) : "—"}</span>
                </div>
              ))}
            </div>
          )}
        </DeepPanel>

        <DeepPanel
          icon={<ScanEye size={15} />}
          title={t("进程监控")}
          on={!!features?.processes}
          to={`/processes?agent=${agent.id}`}
          snippet={processesSnippet}
        >
          <div className="deep-stats">
            <DeepStat label={t("进程")} value={proc?.last_report ? proc.total : "—"} />
            <DeepStat label={t("可疑")} value={proc?.suspicious ?? 0} bad={!!proc?.suspicious} />
            <DeepStat label={t("高占用")} value={proc?.high_usage ?? 0} warn={!!proc?.high_usage} />
          </div>
          <dl className="deep-kv">
            <dt>{t("最近上报")}</dt>
            <dd>{proc?.last_report ? ago(proc.last_report) : <span className="muted">{t("等待上报")}</span>}</dd>
            <dt>{t("白名单")}</dt>
            <dd>
              {t("{0} 条", proc?.rules ?? 0)}
              {proc?.baseline_at ? (
                <span className="muted"> {t("· {0} 建立快照", dateTime(proc.baseline_at))}</span>
              ) : null}
            </dd>
            <dt>{t("命令行")}</dt>
            <dd>{features?.process_cmdline ? t("上报，已脱敏") : <span className="muted">{t("不上报")}</span>}</dd>
          </dl>
        </DeepPanel>
      </div>
    </>
  );
}

interface DeepPanelProps {
  icon: React.ReactNode;
  title: string;
  on: boolean;
  to: string;
  snippet: string;
  children: React.ReactNode;
}

function DeepPanel({ icon, title, on, to, snippet, children }: DeepPanelProps) {
  return (
    <section className={`deep-panel ${on ? "" : "off"}`}>
      <header className="deep-head">
        <span className="deep-icon">{icon}</span>
        <span className="deep-title">{title}</span>
        <span className={`deep-state ${on ? "on" : ""}`}>{on ? t("已开启") : t("未开启")}</span>
        {on && (
          <Link to={to} className="deep-link">
            {t("详情")}
            <ChevronRight size={13} />
          </Link>
        )}
      </header>
      {on ? (
        children
      ) : (
        <div className="deep-off">
          <p>{t("在这台主机的 /etc/acagent/config.yaml 中加入以下配置，然后重启 Agent：")}</p>
          <pre className="mono">{snippet}</pre>
        </div>
      )}
    </section>
  );
}

function DeepStat({
  label,
  value,
  bad,
  warn,
}: {
  label: string;
  value: React.ReactNode;
  bad?: boolean;
  warn?: boolean;
}) {
  return (
    <div className={`deep-stat ${bad ? "bad" : warn ? "warn" : ""}`}>
      <div className="deep-stat-value">{value}</div>
      <div className="deep-stat-label">{label}</div>
    </div>
  );
}

interface EditHostModalProps {
  agent: Agent;
  onClose: () => void;
  onSaved: () => void;
}

function EditHostModal({ agent, onClose, onSaved }: EditHostModalProps) {
  const [form, setForm] = useState({
    name: agent.name,
    group: agent.group,
    region: agent.region,
    note: agent.note,
    public: agent.public,
  });
  const [error, setError] = useState("");

  const save = async () => {
    try {
      await api.patch(`/api/agents/${agent.id}`, form);
      onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Modal
      open
      crumb={agent.name}
      title={t("编辑主机")}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("取消")}
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            {t("保存")}
          </button>
        </>
      }
    >
      <div className="form">
        <Field label={t("名称")}>
          <input
            className="input"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            autoFocus
          />
        </Field>
        <Field label={t("分组")}>
          <input className="input" value={form.group} onChange={(e) => setForm({ ...form, group: e.target.value })} />
        </Field>
        <Field
          label={t("地区")}
          hint={form.region ? undefined : t("按连接 IP 识别，内网或经过代理时识别不准，可以手动指定")}
        >
          <select className="select" value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value })}>
            <option value="">{agent.country ? t("自动：{0}", regionName(agent.country)) : t("自动（未识别）")}</option>
            {regionCodes().map((c) => (
              <option key={c} value={c}>
                {regionName(c)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("备注")} full>
          <input
            className="input"
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
            placeholder={t("例如：主站前端、2C4G")}
          />
        </Field>
        <Switch
          checked={form.public}
          onChange={(v) => setForm({ ...form, public: v })}
          label={t("在公开状态页展示")}
          hint={t("只展示名称、分组和资源占用，不展示 IP 和系统信息")}
        />
        {error && <div className="error-text full">{error}</div>}
      </div>
    </Modal>
  );
}
