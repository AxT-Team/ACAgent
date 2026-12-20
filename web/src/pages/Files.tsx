import { NumberInput } from "../components/ui/NumberInput";
import {
  Bug,
  FolderSearch,
  Hourglass,
  Package,
  Pencil,
  Plus,
  ScrollText,
  Settings2,
  Trash,
  Trash2,
  TrendingUp,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import type { Agent, FileLimits, FileResult, FileState, FileTarget, FileWatch } from "../api/types";
import { ChartLegend, MetricChart, chartColors } from "../components/charts/MetricChart";
import { DeepNotice } from "../components/DeepNotice";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { CheckList } from "../components/ui/CheckList";
import { Empty } from "../components/ui/Empty";
import { Field, FieldBlock, Segmented } from "../components/ui/Field";
import { ListGroup } from "../components/ui/ListGroup";
import { Modal } from "../components/ui/Modal";
import { Track } from "../components/ui/Progress";
import { SearchInput } from "../components/ui/SearchInput";
import { StatusIcon } from "../components/ui/StatusIcon";
import { Switch } from "../components/ui/Switch";
import { useApi } from "../hooks/useApi";
import { GB, KB, MB, fileAccess, fileError, fileStateKind, fileStateLabel, filesSnippet } from "../lib/deep";
import { ago, bytes, dateTime } from "../lib/format";
import { t, tServer } from "../i18n";
import { tx } from "../i18n/tx";

const stateOrder: FileState[] = ["breach", "error", "pending", "ok"];
type Tab = "status" | "rules";
type Filter = "all" | FileState;

const noLimits: FileLimits = { total_bytes: null, file_count: null, largest_bytes: null, growth_bytes: null };

const blank: Partial<FileWatch> = {
  name: "",
  path: "",
  patterns: [],
  agents: [],
  max_depth: 0,
  min_age_s: 0,
  interval_s: 300,
  timeout_s: 30,
  limits: noLimits,
  enabled: true,
};

interface Template {
  label: string;
  desc: string;
  icon: typeof ScrollText;
  watch: Partial<FileWatch>;
}

const templates: Template[] = [
  {
    label: t("日志目录过大"),
    desc: t("/var/log 总大小"),
    icon: ScrollText,
    watch: { name: t("日志目录"), path: "/var/log", interval_s: 600, limits: { ...noLimits, total_bytes: 2 * GB } },
  },
  {
    label: t("单个日志过大"),
    desc: t("*.log 单文件与增长"),
    icon: TrendingUp,
    watch: {
      name: t("单个日志文件"),
      path: "/var/log",
      patterns: ["*.log", "*.log.*"],
      limits: { ...noLimits, largest_bytes: 500 * MB, growth_bytes: 200 * MB },
    },
  },
  {
    label: t("包管理缓存"),
    desc: t("/var/cache 总大小"),
    icon: Package,
    watch: { name: t("系统缓存"), path: "/var/cache", interval_s: 1800, limits: { ...noLimits, total_bytes: 2 * GB } },
  },
  {
    label: t("过期临时文件"),
    desc: t("7 天未修改的文件"),
    icon: Trash,
    watch: {
      name: t("过期临时文件"),
      path: "/var/tmp",
      min_age_s: 7 * 86400,
      interval_s: 1800,
      limits: { ...noLimits, file_count: 1000, total_bytes: GB },
    },
  },
  {
    label: t("核心转储"),
    desc: t("出现任何文件即超限"),
    icon: Bug,
    watch: { name: t("核心转储"), path: "/var/lib/systemd/coredump", limits: { ...noLimits, file_count: 0 } },
  },
  { label: t("自定义"), desc: t("从空白开始"), icon: Settings2, watch: {} },
];

function conditions(l: FileLimits): string[] {
  const out: string[] = [];
  if (l.total_bytes !== null) out.push(t("总大小 > {0}", bytes(l.total_bytes, 0)));
  if (l.file_count !== null) out.push(l.file_count === 0 ? t("存在任何文件") : t("文件数 > {0}", l.file_count));
  if (l.largest_bytes !== null) out.push(t("单文件 > {0}", bytes(l.largest_bytes, 0)));
  if (l.growth_bytes !== null) out.push(t("每小时增长 > {0}", bytes(l.growth_bytes, 0)));
  return out;
}

function scope(w: Pick<FileWatch, "patterns" | "exclude" | "min_age_s" | "max_depth">): string {
  const parts: string[] = [];
  if (w.patterns.length > 0) parts.push(w.patterns.join(" "));
  if (w.exclude?.length) parts.push(t("排除 {0}", w.exclude.join(" ")));
  if (w.min_age_s > 0) parts.push(t("{0} 天前", Math.round(w.min_age_s / 86400)));
  if (w.max_depth > 0) parts.push(t("深度 {0}", w.max_depth));
  return parts.join(" · ");
}

function growthText(g: number | null): string {
  if (g === null) return "—";
  return `${g < 0 ? "−" : "+"}${bytes(Math.abs(g))}/h`;
}

interface Pair {
  watch: FileWatch;
  target: FileTarget;
}

export function FilesPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const watches = useApi<FileWatch[]>("/api/files", 15000);
  const agents = useApi<Agent[]>("/api/agents");
  const [tab, setTab] = useState<Tab>("status");
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [agentFilter, setAgentFilter] = useState(params.get("agent") ?? "");
  const [editing, setEditing] = useState<Partial<FileWatch> | null>(null);
  const [detail, setDetail] = useState<{ watchId: number; agentId: string } | null>(null);
  const list = watches.data ?? [];

  useEffect(() => {
    if (params.get("new") === "1") {
      setEditing({ ...blank });
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  const pairs = useMemo(
    () =>
      list
        .filter((w) => w.enabled)
        .flatMap((w) => w.targets.map((tg) => ({ watch: w, target: tg })))
        .filter((p) => !agentFilter || p.target.agent_id === agentFilter),
    [list, agentFilter],
  );
  const counts = stateOrder.reduce<Record<string, number>>((acc, s) => {
    acc[s] = pairs.filter((p) => p.target.state === s).length;
    return acc;
  }, {});
  const needle = query.trim().toLowerCase();
  const shown = pairs.filter(
    (p) =>
      (filter === "all" || p.target.state === filter) &&
      (!needle || `${p.watch.name} ${p.watch.path} ${p.target.agent_name}`.toLowerCase().includes(needle)),
  );
  const rules = list.filter(
    (w) => !needle || `${w.name} ${w.path} ${w.patterns.join(" ")}`.toLowerCase().includes(needle),
  );

  const open = detail ? pairs.find((p) => p.watch.id === detail.watchId && p.target.agent_id === detail.agentId) : null;

  const toggle = async (w: FileWatch) => {
    await api.put(`/api/files/${w.id}`, { ...w, enabled: !w.enabled });
    toast(t("{0} 已{1}", w.name, w.enabled ? t("停用") : t("启用")));
    void watches.reload();
  };

  const remove = async (w: FileWatch) => {
    const ok = await confirm({
      title: t("删除 {0}", w.name),
      message: t("该规则在所有主机上的统计记录都会被删除。"),
      confirm: t("删除"),
      danger: true,
    });
    if (ok) {
      await api.del(`/api/files/${w.id}`);
      toast(t("已删除 {0}", w.name));
      void watches.reload();
    }
  };

  const newButton = (
    <button type="button" className="btn btn-primary" onClick={() => setEditing({ ...blank })}>
      <Plus size={14} />
      {t("新建规则")}
    </button>
  );

  return (
    <div className="page">
      <div className="page-head page-head-row">
        <div>
          <h1 className="page-title">{t("文件监控")}</h1>
          <p className="page-sub">
            {tx("共 {0} 条规则，{1} 项超限", <b>{list.length}</b>, <b>{counts.breach ?? 0}</b>)}
          </p>
        </div>
        <div className="page-actions">{newButton}</div>
      </div>

      {list.length === 0 ? (
        <div className="card">
          <Empty
            icon={<FolderSearch size={16} />}
            title={t("还没有文件监控规则")}
            hint={t(
              "例如：/var/log 超过 2 GB、单个日志超过 500 MB、出现核心转储文件。主机需要先在 Agent 配置中开启文件统计。",
            )}
            action={newButton}
          />
        </div>
      ) : (
        <>
          <div className="toolbar toolbar-wrap">
            <Segmented
              value={tab}
              onChange={setTab}
              options={[
                { value: "status", label: t("状态"), count: pairs.length },
                { value: "rules", label: t("规则"), count: list.length },
              ]}
            />
            <SearchInput value={query} onChange={setQuery} placeholder={t("搜索名称、路径或主机…")} />
            {tab === "status" && (
              <>
                <Segmented
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { value: "all", label: t("全部"), count: pairs.length },
                    { value: "breach", label: t("超限"), count: counts.breach },
                    { value: "error", label: t("异常"), count: counts.error },
                    { value: "ok", label: t("正常"), count: counts.ok },
                  ]}
                />
                <select
                  className="select toolbar-select"
                  value={agentFilter}
                  onChange={(e) => setAgentFilter(e.target.value)}
                >
                  <option value="">{t("全部主机")}</option>
                  {(agents.data ?? []).map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>

          {tab === "status" &&
            (shown.length === 0 ? (
              <div className="card">
                <Empty
                  icon={<FolderSearch size={16} />}
                  title={t("没有匹配的结果")}
                  hint={t("换个关键字或筛选条件试试")}
                />
              </div>
            ) : (
              <div className="list-card">
                {stateOrder.map((state) => {
                  const items = shown.filter((p) => p.target.state === state);
                  if (items.length === 0) return null;
                  return (
                    <ListGroup
                      key={state}
                      title={fileStateLabel[state]}
                      count={items.length}
                      icon={<StatusIcon state={fileStateKind[state]} />}
                    >
                      {items.map((p) => (
                        <StatusRow
                          key={`${p.watch.id}:${p.target.agent_id}`}
                          pair={p}
                          onOpen={() => setDetail({ watchId: p.watch.id, agentId: p.target.agent_id })}
                        />
                      ))}
                    </ListGroup>
                  );
                })}
              </div>
            ))}

          {tab === "rules" && (
            <div className="list-card">
              {rules.map((w) => {
                const breach = w.targets.filter((tg) => tg.state === "breach").length;
                return (
                  <div key={w.id} className="lrow fw-rule-row clickable" onClick={() => setEditing(w)}>
                    <div style={{ minWidth: 0 }}>
                      <div className="lrow-title">
                        <StatusIcon state={!w.enabled ? "paused" : breach > 0 ? "down" : "up"} />
                        <span className="ellipsis">{w.name}</span>
                      </div>
                      <div className="lrow-sub ellipsis mono">
                        {w.path}
                        {scope(w) && <span className="muted"> · {scope(w)}</span>}
                      </div>
                    </div>
                    <div className="hide-sm cond-list">
                      {conditions(w.limits).length === 0 ? (
                        <span className="muted small">{t("只记录，不判断超限")}</span>
                      ) : (
                        conditions(w.limits).map((c) => (
                          <span key={c} className="cond">
                            {c}
                          </span>
                        ))
                      )}
                    </div>
                    <div className="hide-sm">
                      <span className="chip">
                        {w.agents.length === 0 ? t("全部主机") : t("{0} 台主机", w.agents.length)}
                        {breach > 0 && <span style={{ color: "var(--red)" }}> {t("· {0} 超限", breach)}</span>}
                      </span>
                    </div>
                    <div className="lrow-meta hide-md">{t("每 {0} 分钟", Math.round(w.interval_s / 60))}</div>
                    <div onClick={(e) => e.stopPropagation()}>
                      <Switch checked={w.enabled} onChange={() => void toggle(w)} />
                    </div>
                    <div className="lrow-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-sm"
                        onClick={() => setEditing(w)}
                        title={t("编辑")}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-sm"
                        onClick={() => remove(w)}
                        title={t("删除")}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {open && (
        <DetailModal
          pair={open}
          onClose={() => setDetail(null)}
          onEdit={() => {
            setDetail(null);
            setEditing(open.watch);
          }}
        />
      )}
      {editing && (
        <WatchModal
          watch={editing}
          agents={agents.data ?? []}
          onClose={() => setEditing(null)}
          onSaved={(name) => {
            toast(t("已保存 {0}", name));
            void watches.reload();
          }}
        />
      )}
    </div>
  );
}

function StatusRow({ pair, onOpen }: { pair: Pair; onOpen: () => void }) {
  const { watch: w, target: tg } = pair;
  const last = tg.last;
  const limit = w.limits.total_bytes;
  const usage = last && limit ? (last.total_bytes / limit) * 100 : null;
  return (
    <div className="lrow fw-row clickable" onClick={onOpen}>
      <div style={{ minWidth: 0 }}>
        <div className="lrow-title">
          <StatusIcon state={fileStateKind[tg.state]} />
          <span className="ellipsis">{w.name}</span>
          <span className="chip">{tg.agent_name}</span>
        </div>
        <div className="lrow-sub ellipsis mono">
          {tg.state === "breach" ? (
            <span style={{ color: "var(--red)" }}>{tg.breaches.map(tServer).join(t("；"))}</span>
          ) : tg.state === "error" ? (
            <span style={{ color: "var(--amber)" }}>{fileError(last?.error)}</span>
          ) : tg.state === "pending" ? (
            (fileAccess(tg.features, w.path) ?? t("等待首次统计"))
          ) : (
            w.path
          )}
        </div>
      </div>
      <div className="hide-sm">
        <div className="fw-size">
          <b>{last?.ok ? bytes(last.total_bytes) : "—"}</b>
          {limit !== null && <span className="muted"> / {bytes(limit, 0)}</span>}
        </div>
        {usage !== null ? <Track value={usage} /> : <div className="lrow-sub">{scope(w) || t("全部文件")}</div>}
      </div>
      <div className="lrow-meta hide-sm">
        <div>{last?.ok ? last.file_count.toLocaleString() : "—"}</div>
        <div className="muted">{t("文件")}</div>
      </div>
      <div className="lrow-meta hide-md">
        <div>{last?.ok && last.largest_bytes > 0 ? bytes(last.largest_bytes) : "—"}</div>
        <div className="muted">{t("最大文件")}</div>
      </div>
      <div className="lrow-meta hide-md">
        <div>{growthText(tg.growth)}</div>
        <div className="muted">{t("增长")}</div>
      </div>
      <div className="lrow-meta">
        <div className="show-sm">{last?.ok ? bytes(last.total_bytes) : "—"}</div>
        <div className="sm-muted">{ago(last?.ts)}</div>
        {last?.truncated && <div style={{ color: "var(--amber)" }}>{t("不完整")}</div>}
      </div>
    </div>
  );
}

type Range = "24h" | "7d" | "30d";

function DetailModal({ pair, onClose, onEdit }: { pair: Pair; onClose: () => void; onEdit: () => void }) {
  const { watch: w, target: tg } = pair;
  const [range, setRange] = useState<Range>("24h");
  const history = useApi<FileResult[]>(
    `/api/files/${w.id}/results?agent=${encodeURIComponent(tg.agent_id)}&range=${range}`,
    60000,
  );
  const points = useMemo(() => (history.data ?? []).filter((r) => r.ok), [history.data]);
  const series = useMemo(
    () => [
      { label: t("总大小"), color: chartColors.primary, values: points.map((p) => p.total_bytes) },
      { label: t("最大文件"), color: chartColors.accent, values: points.map((p) => p.largest_bytes) },
    ],
    [points],
  );
  const last = tg.last;
  const access = fileAccess(tg.features, w.path);

  return (
    <Modal
      open
      size="wide"
      crumb={t("文件监控 / {0}", tg.agent_name)}
      title={w.name}
      onClose={onClose}
      footer={
        <>
          <Link to={`/hosts/${tg.agent_id}`} className="btn">
            {t("查看主机")}
          </Link>
          <button type="button" className="btn btn-primary" onClick={onEdit}>
            <Pencil size={13} />
            {t("编辑规则")}
          </button>
        </>
      }
    >
      <div className="form">
        <div className="full detail-status">
          <StatusIcon state={fileStateKind[tg.state]} size={16} />
          <b>{fileStateLabel[tg.state]}</b>
          <span className="muted">
            {tg.state === "pending" ? "" : t("自 {0}", dateTime(tg.since))} · <span className="mono">{w.path}</span>
          </span>
        </div>

        {tg.breaches.length > 0 && (
          <div className="notice danger full">
            <TriangleAlert size={14} />
            <span>{tg.breaches.map(tServer).join(t("；"))}</span>
          </div>
        )}
        {tg.state === "error" && (
          <div className="notice full">
            <TriangleAlert size={14} />
            <span>{fileError(last?.error)}</span>
          </div>
        )}
        {access && (
          <div className="full">
            <DeepNotice snippet={filesSnippet}>
              {t(
                "{0} {1}。需要在该主机的 /etc/acagent/config.yaml 中开启，并把路径加入 allow_paths，然后重启 acagent。面板无法替主机开启。",
                tg.agent_name,
                access,
              )}
            </DeepNotice>
          </div>
        )}
        {last?.truncated && (
          <div className="notice full">
            <Hourglass size={14} />
            <span>{t("本次统计达到条目上限或超时，结果偏小。可以缩小路径范围或在 Agent 本地调大 max_entries。")}</span>
          </div>
        )}

        <dl className="kv full fw-kv">
          <dt>{t("总大小")}</dt>
          <dd>{last?.ok ? bytes(last.total_bytes) : "—"}</dd>
          <dt>{t("文件 / 目录")}</dt>
          <dd>{last?.ok ? `${last.file_count.toLocaleString()} / ${last.dir_count.toLocaleString()}` : "—"}</dd>
          <dt>{t("每小时增长")}</dt>
          <dd>{growthText(tg.growth)}</dd>
          <dt>{t("范围")}</dt>
          <dd>{scope(w) || t("全部文件，不限深度")}</dd>
          <dt>{t("上次统计")}</dt>
          <dd>
            {dateTime(last?.ts)}
            {tg.duration_ms > 0 && <span className="muted"> {t("· 耗时 {0} ms", tg.duration_ms)}</span>}
            {tg.denied > 0 && <span style={{ color: "var(--amber)" }}> {t("· {0} 个目录无权限", tg.denied)}</span>}
          </dd>
        </dl>

        <div className="full">
          <div className="section-head" style={{ marginTop: 0 }}>
            <div className="section-title">
              {t("大小变化")} <span className="muted">{points.length} points</span>
            </div>
            <div className="row" style={{ gap: 12 }}>
              <ChartLegend series={series} />
              <Segmented
                value={range}
                onChange={setRange}
                options={[
                  { value: "24h", label: "24h" },
                  { value: "7d", label: "7d" },
                  { value: "30d", label: "30d" },
                ]}
              />
            </div>
          </div>
          <div className="card chart-card">
            <div className="card-body">
              <MetricChart times={points.map((p) => p.ts)} series={series} height={160} format={(v) => bytes(v, 0)} />
            </div>
          </div>
        </div>

        {tg.top.length > 0 && (
          <div className="full">
            <div className="field-label" style={{ marginBottom: 8 }}>
              {t("最大的文件")}
            </div>
            <div className="list-card">
              {tg.top.map((f) => (
                <div key={f.path} className="lrow fw-top-row">
                  <span className="mono ellipsis" title={f.path}>
                    {f.path}
                  </span>
                  <span className="lrow-meta hide-sm">{dateTime(f.mtime * 1000)}</span>
                  <span className="lrow-meta">{bytes(f.size)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

const sizeUnits = [
  { label: "KB", value: KB },
  { label: "MB", value: MB },
  { label: "GB", value: GB },
  { label: "TB", value: GB * 1024 },
];

function unitFor(v: number | null): number {
  if (!v) return MB;
  return [...sizeUnits].reverse().find((u) => v >= u.value && v % u.value === 0)?.value ?? MB;
}

// SizeInput edits an optional byte limit; empty means the check is off.
function SizeInput({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const [unit, setUnit] = useState(() => unitFor(value));
  return (
    <div className="input-group">
      <NumberInput
        min={0}
        decimal
        nullable
        placeholder={t("不检查")}
        value={value === null ? null : +(value / unit).toFixed(2)}
        onChange={(v) => onChange(v === null ? null : Math.round(v * unit))}
      />
      <select
        className="select"
        value={unit}
        onChange={(e) => {
          const next = Number(e.target.value);
          if (value !== null) onChange(Math.round((value / unit) * next));
          setUnit(next);
        }}
      >
        {sizeUnits.map((u) => (
          <option key={u.label} value={u.value}>
            {u.label}
          </option>
        ))}
      </select>
    </div>
  );
}

interface WatchModalProps {
  watch: Partial<FileWatch>;
  agents: Agent[];
  onClose: () => void;
  onSaved: (name: string) => void;
}

function WatchModal({ watch, agents, onClose, onSaved }: WatchModalProps) {
  const [w, setW] = useState<Partial<FileWatch>>({ ...blank, ...watch, limits: { ...noLimits, ...watch.limits } });
  const [patterns, setPatterns] = useState((watch.patterns ?? []).join(" "));
  const [exclude, setExclude] = useState((watch.exclude ?? []).join(" "));
  const [allHosts, setAllHosts] = useState((watch.agents ?? []).length === 0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const limits = w.limits ?? noLimits;
  const setLimit = (patch: Partial<FileLimits>) => setW({ ...w, limits: { ...limits, ...patch } });

  const targets = allHosts ? agents : agents.filter((a) => (w.agents ?? []).includes(a.id));
  const blocked = targets
    .map((a) => ({ a, why: fileAccess(a.host_info.features, w.path ?? "") }))
    .filter((x) => x.why !== null);

  const applyTemplate = (tg: Template) => {
    setW({ ...blank, ...tg.watch, agents: w.agents, limits: { ...noLimits, ...tg.watch.limits } });
    setPatterns((tg.watch.patterns ?? []).join(" "));
    setExclude((tg.watch.exclude ?? []).join(" "));
  };

  const save = async () => {
    setSaving(true);
    try {
      const body = {
        ...w,
        agents: allHosts ? [] : w.agents,
        patterns: patterns.split(/[\s,]+/).filter(Boolean),
        exclude: exclude.split(/[\s,]+/).filter(Boolean),
        interval_s: Number(w.interval_s),
        timeout_s: Number(w.timeout_s),
        max_depth: Number(w.max_depth),
        min_age_s: Number(w.min_age_s),
      };
      if (w.id) {
        await api.put(`/api/files/${w.id}`, body);
      } else {
        await api.post("/api/files", body);
      }
      onSaved(w.name ?? "");
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      crumb={t("文件监控")}
      title={w.id ? w.name : t("新建规则")}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("取消")}
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? t("保存中…") : w.id ? t("保存") : t("创建")}
          </button>
        </>
      }
    >
      <div className="form">
        {!w.id && (
          <div className="form-section">
            <div className="form-section-title">{t("模板")}</div>
            <div className="option-grid">
              {templates.map((tg) => (
                <button key={tg.label} type="button" className="option-card" onClick={() => applyTemplate(tg)}>
                  <tg.icon size={16} />
                  <div>
                    <div className="t">{tg.label}</div>
                    <div className="d">{tg.desc}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="form-section">
          <div className="form-section-title">{t("范围")}</div>
          <Field label={t("名称")} full>
            <input
              className="input"
              value={w.name ?? ""}
              onChange={(e) => setW({ ...w, name: e.target.value })}
              placeholder={t("例如 Nginx 日志")}
              autoFocus
            />
          </Field>
          <Field label={t("路径")} hint={t("文件或目录的绝对路径，必须位于主机 allow_paths 允许的目录内")} full>
            <input
              className="input mono"
              value={w.path ?? ""}
              onChange={(e) => setW({ ...w, path: e.target.value })}
              placeholder="/var/log/nginx"
            />
          </Field>
          <Field label={t("文件名匹配")} hint={t("通配符，空格分隔，例如 *.log *.gz；留空统计全部文件")} full>
            <input
              className="input mono"
              value={patterns}
              onChange={(e) => setPatterns(e.target.value)}
              placeholder="*.log *.log.*"
            />
          </Field>
          <Field
            label={t("排除")}
            hint={t("跳过的文件或目录，空格分隔：名称通配符（如 node_modules *.tmp）或路径内的绝对路径；旧版 Agent 会忽略此项")}
            full
          >
            <input
              className="input mono"
              value={exclude}
              onChange={(e) => setExclude(e.target.value)}
              placeholder="node_modules *.tmp /var/lib/docker"
            />
          </Field>
          <Field label={t("最大深度")} hint={t("1 表示只统计该目录下一层，0 不限")}>
            <NumberInput min={0} max={64} value={w.max_depth} onChange={(v) => setW({ ...w, max_depth: v ?? 0 })} />
          </Field>
          <Field label={t("只统计多少天前的文件")} hint={t("按修改时间，0 表示全部")}>
            <NumberInput
              min={0}
              max={3650}
              value={Math.round((w.min_age_s ?? 0) / 86400)}
              onChange={(v) => setW({ ...w, min_age_s: (v ?? 0) * 86400 })}
            />
          </Field>
        </div>

        <div className="form-section">
          <div className="form-section-title">{t("条件")}</div>
          <Field label={t("总大小超过")}>
            <SizeInput value={limits.total_bytes} onChange={(v) => setLimit({ total_bytes: v })} />
          </Field>
          <Field label={t("文件数超过")} hint={t("填 0 表示出现任何文件即超限")}>
            <NumberInput
              min={0}
              nullable
              placeholder={t("不检查")}
              value={limits.file_count ?? null}
              onChange={(v) => setLimit({ file_count: v })}
            />
          </Field>
          <Field label={t("单个文件超过")}>
            <SizeInput value={limits.largest_bytes} onChange={(v) => setLimit({ largest_bytes: v })} />
          </Field>
          <Field label={t("每小时增长超过")} hint={t("至少有 30 分钟的记录后开始判断")}>
            <SizeInput value={limits.growth_bytes} onChange={(v) => setLimit({ growth_bytes: v })} />
          </Field>
          <span className="field-hint full">{t("留空的条件不检查。需要通知时，在告警中心添加“文件超限”规则。")}</span>
        </div>

        <div className="form-section">
          <div className="form-section-title">{t("主机与调度")}</div>
          <div className="full">
            <Switch checked={allHosts} onChange={setAllHosts} label={t("全部主机")} hint={t("包括以后新增的主机")} />
          </div>
          {!allHosts && (
            <FieldBlock label={t("主机")} full>
              <CheckList
                items={agents.map((a) => ({
                  id: a.id,
                  label: a.name,
                  meta: a.host_info.features?.files ? undefined : t("未开启"),
                }))}
                value={w.agents ?? []}
                onChange={(v) => setW({ ...w, agents: v })}
                empty={t("还没有主机")}
              />
            </FieldBlock>
          )}
          {blocked.length > 0 && (
            <div className="full">
              <DeepNotice snippet={filesSnippet}>
                {t(
                  "{0}{1}无法统计该路径。需要在主机本地的 Agent 配置中开启并允许该目录：",
                  blocked
                    .slice(0, 4)
                    .map((x) => t("{0}（{1}）", x.a.name, x.why ?? ""))
                    .join(t("、")),
                  blocked.length > 4 ? t(" 等 {0} 台主机", blocked.length) : "",
                )}
              </DeepNotice>
            </div>
          )}
          <Field label={t("间隔（秒）")} hint={t("最小 60 秒")}>
            <NumberInput
              min={60}
              max={86400}
              value={w.interval_s}
              onChange={(v) => setW({ ...w, interval_s: v ?? 300 })}
            />
          </Field>
          <Field label={t("超时（秒）")} hint={t("1–60 秒，超时后结果标记为不完整")}>
            <NumberInput min={1} max={60} value={w.timeout_s} onChange={(v) => setW({ ...w, timeout_s: v ?? 30 })} />
          </Field>
          <Switch checked={!!w.enabled} onChange={(v) => setW({ ...w, enabled: v })} label={t("启用")} />
        </div>
        {error && <div className="error-text full">{error}</div>}
      </div>
    </Modal>
  );
}
