import { NumberInput } from "../components/ui/NumberInput";
import { CheckCheck, ListChecks, Plus, ScanEye, Settings2, ShieldCheck, ShieldPlus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import type {
  Agent,
  ProcessConfig,
  ProcessEvent,
  ProcessGroup,
  ProcessHost,
  ProcessRule,
  ProcessSnapshot,
} from "../api/types";
import { DeepNotice } from "../components/DeepNotice";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { Badge } from "../components/ui/Badge";
import { CheckList } from "../components/ui/CheckList";
import { Empty } from "../components/ui/Empty";
import { Field, FieldBlock, Segmented } from "../components/ui/Field";
import { ListGroup } from "../components/ui/ListGroup";
import { Modal } from "../components/ui/Modal";
import { SearchInput } from "../components/ui/SearchInput";
import { StatusIcon, type StatusKind } from "../components/ui/StatusIcon";
import { Switch } from "../components/ui/Switch";
import { useApi } from "../hooks/useApi";
import { isSuspicious, literal, processFlagMeta, processesSnippet } from "../lib/deep";
import { ago, bytes, dateTime } from "../lib/format";
import { t, tServer } from "../i18n";
import { tx } from "../i18n/tx";

type Tab = "events" | "hosts" | "rules";

function hostKind(h: ProcessHost): StatusKind {
  if (!h.covered) return "paused";
  if (!h.features?.processes) return "offline";
  if (h.suspicious > 0) return "down";
  if (!h.last_report) return "pending";
  return "up";
}

function hostState(h: ProcessHost): string {
  if (!h.covered) return t("面板未对该主机启用");
  if (!h.features?.processes) return t("Agent 未开启进程监控");
  if (!h.last_report) return t("等待首次上报");
  return t("{0} 个进程 · {1} 个程序 · {2}", h.total, h.groups, ago(h.last_report));
}

export function ProcessesPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const [params] = useSearchParams();
  const [tab, setTab] = useState<Tab>("events");
  const [agentFilter, setAgentFilter] = useState(params.get("agent") ?? "");
  const [query, setQuery] = useState("");
  const hosts = useApi<ProcessHost[]>("/api/processes/hosts", 15000);
  const events = useApi<ProcessEvent[]>(
    `/api/processes/events?limit=500${agentFilter ? `&agent=${encodeURIComponent(agentFilter)}` : ""}`,
    15000,
  );
  const rules = useApi<ProcessRule[]>("/api/processes/whitelist");
  const agents = useApi<Agent[]>("/api/agents");
  const [settings, setSettings] = useState(false);
  const [viewing, setViewing] = useState<ProcessHost | null>(null);
  const [addingRule, setAddingRule] = useState(false);

  const hostList = hosts.data ?? [];
  const eventList = events.data ?? [];
  const ruleList = rules.data ?? [];
  const hostName = (id: string) => hostList.find((h) => h.agent_id === id)?.agent_name ?? (id || t("全部主机"));
  const needle = query.trim().toLowerCase();
  const match = (text: string) => !needle || text.toLowerCase().includes(needle);

  const pending = eventList.filter((e) => isSuspicious(e.kind) && !e.handled_at);
  const running = eventList.filter((e) => !isSuspicious(e.kind) && e.active);
  const history = eventList.filter((e) => !pending.includes(e) && !running.includes(e));
  const enabledHosts = hostList.filter((h) => h.features?.processes).length;

  const reloadAll = () => {
    void events.reload();
    void hosts.reload();
    void rules.reload();
  };

  const handle = async (ids?: number[]) => {
    await api.post("/api/processes/events/handle", { agent_id: agentFilter, ids: ids ?? [] });
    toast(ids ? t("已标记为已处理") : t("全部标记为已处理"));
    reloadAll();
  };

  const allow = async (e: ProcessEvent, allHosts: boolean) => {
    await api.post(`/api/processes/events/${e.id}/allow`, { all_hosts: allHosts });
    toast(t("已将 {0} 加入{1}白名单", e.name, allHosts ? t("全部主机的") : ""));
    reloadAll();
  };

  const removeRule = async (r: ProcessRule) => {
    const ok = await confirm({
      title: t("删除白名单 {0}", r.pattern),
      message: t("之后再出现匹配的程序会被记录为新程序。"),
      confirm: t("删除"),
      danger: true,
    });
    if (ok) {
      await api.del(`/api/processes/whitelist/${r.id}`);
      toast(t("已删除"));
      void rules.reload();
      void hosts.reload();
    }
  };

  const eventRow = (e: ProcessEvent) => (
    <EventRow
      key={e.id}
      event={e}
      host={hostName(e.agent_id)}
      onHandle={() => handle([e.id])}
      onAllow={(all) => allow(e, all)}
    />
  );

  return (
    <div className="page">
      <div className="page-head page-head-row">
        <div>
          <h1 className="page-title">{t("进程监控")}</h1>
          <p className="page-sub">
            {tx("{0} 台主机已开启，{1} 条待处理", <b>{enabledHosts}</b>, <b>{pending.length}</b>)}
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn" onClick={() => setSettings(true)}>
            <Settings2 size={14} />
            {t("检测设置")}
          </button>
        </div>
      </div>

      {hostList.length > 0 && enabledHosts === 0 && (
        <div style={{ marginBottom: 16 }}>
          <DeepNotice snippet={processesSnippet}>
            {t(
              "还没有主机开启进程监控。进程监控默认关闭，需要在主机的 /etc/acagent/config.yaml 中加入以下配置并重启 acagent，面板无法替主机开启。",
            )}
          </DeepNotice>
        </div>
      )}

      <div className="toolbar toolbar-wrap">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "events", label: t("记录"), count: pending.length + running.length },
            { value: "hosts", label: t("主机"), count: hostList.length },
            { value: "rules", label: t("白名单"), count: ruleList.length },
          ]}
        />
        <SearchInput value={query} onChange={setQuery} placeholder={t("搜索程序、路径或用户…")} />
        {tab === "events" && (
          <select
            className="select toolbar-select"
            value={agentFilter}
            onChange={(e) => setAgentFilter(e.target.value)}
          >
            <option value="">{t("全部主机")}</option>
            {hostList.map((h) => (
              <option key={h.agent_id} value={h.agent_id}>
                {h.agent_name}
              </option>
            ))}
          </select>
        )}
        <span className="spacer" />
        {tab === "events" && pending.length > 0 && (
          <button type="button" className="btn btn-sm" onClick={() => handle()}>
            <CheckCheck size={13} />
            {t("全部标记为已处理")}
          </button>
        )}
        {tab === "rules" && (
          <button type="button" className="btn btn-sm" onClick={() => setAddingRule(true)}>
            <Plus size={13} />
            {t("添加规则")}
          </button>
        )}
      </div>

      {tab === "events" &&
        (eventList.length === 0 ? (
          <div className="card">
            <Empty
              icon={<ShieldCheck size={16} />}
              title={t("没有进程记录")}
              hint={t("首次上报会自动保存为白名单，之后出现的新程序、可疑程序和高占用进程会记录在这里。")}
            />
          </div>
        ) : (
          <div className="list-card">
            {[
              { title: t("待处理"), items: pending, icon: <StatusIcon state="down" />, open: true },
              { title: t("高占用中"), items: running, icon: <StatusIcon state="pending" />, open: true },
              {
                title: t("历史"),
                items: history,
                icon: <StatusIcon state="up" />,
                open: pending.length + running.length === 0,
              },
            ]
              .map((g) => ({ ...g, items: g.items.filter((e) => match(`${e.name} ${e.exe} ${e.user} ${e.cmdline}`)) }))
              .filter((g) => g.items.length > 0)
              .map((g) => (
                <ListGroup key={g.title} title={g.title} count={g.items.length} icon={g.icon} defaultOpen={g.open}>
                  {g.items.map(eventRow)}
                </ListGroup>
              ))}
          </div>
        ))}

      {tab === "hosts" &&
        (hostList.length === 0 ? (
          <div className="card">
            <Empty icon={<ScanEye size={16} />} title={t("还没有主机")} hint={t("先在主机页面添加主机")} />
          </div>
        ) : (
          <div className="list-card">
            {hostList
              .filter((h) => match(h.agent_name))
              .map((h) => (
                <div key={h.agent_id} className="lrow pm-host-row clickable" onClick={() => setViewing(h)}>
                  <div style={{ minWidth: 0 }}>
                    <div className="lrow-title">
                      <StatusIcon state={hostKind(h)} />
                      <span className="ellipsis">{h.agent_name}</span>
                      {h.features?.process_cmdline && <span className="type-tag">CMDLINE</span>}
                    </div>
                    <div className="lrow-sub">{hostState(h)}</div>
                  </div>
                  <div className="lrow-meta hide-sm">
                    <div>{h.rules}</div>
                    <div className="muted">{t("白名单")}</div>
                  </div>
                  <div className="lrow-meta hide-sm">
                    <div>{h.baseline_at ? dateTime(h.baseline_at) : "—"}</div>
                    <div className="muted">{t("快照时间")}</div>
                  </div>
                  <div className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
                    {h.suspicious > 0 && <Badge tone="red">{t("{0} 待处理", h.suspicious)}</Badge>}
                    {h.high_usage > 0 && <Badge tone="amber">{t("{0} 高占用", h.high_usage)}</Badge>}
                  </div>
                </div>
              ))}
          </div>
        ))}

      {tab === "rules" &&
        (ruleList.length === 0 ? (
          <div className="card">
            <Empty
              icon={<ListChecks size={16} />}
              title={t("白名单为空")}
              hint={t("在“主机”中打开一台主机，把当前进程列表保存为白名单；也可以手动添加规则。")}
            />
          </div>
        ) : (
          <div className="list-card">
            {ruleList
              .filter((r) => match(`${r.pattern} ${r.user} ${r.note}`))
              .map((r) => (
                <div key={r.id} className="lrow pm-rule-row">
                  <div style={{ minWidth: 0 }}>
                    <div className="lrow-title mono ellipsis" title={r.pattern}>
                      {r.pattern}
                    </div>
                    {r.note && <div className="lrow-sub ellipsis">{tServer(r.note)}</div>}
                  </div>
                  <div className="hide-sm">
                    <span className="chip">{r.agent_id ? hostName(r.agent_id) : t("全部主机")}</span>
                  </div>
                  <div className="lrow-meta hide-sm">{r.user || t("任意用户")}</div>
                  <div className="hide-md">
                    <Badge tone={r.source === "snapshot" ? "gray" : "blue"}>
                      {r.source === "snapshot" ? t("快照") : t("手动")}
                    </Badge>
                  </div>
                  <div className="lrow-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon btn-sm"
                      onClick={() => removeRule(r)}
                      title={t("删除")}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
          </div>
        ))}

      {settings && (
        <SettingsModal
          agents={agents.data ?? []}
          onClose={() => setSettings(false)}
          onSaved={() => {
            toast(t("已保存检测设置"));
            void hosts.reload();
          }}
        />
      )}
      {viewing && <SnapshotModal host={viewing} onClose={() => setViewing(null)} onChanged={reloadAll} />}
      {addingRule && (
        <RuleModal
          hosts={hostList}
          onClose={() => setAddingRule(false)}
          onSaved={() => {
            toast(t("已添加白名单规则"));
            reloadAll();
          }}
        />
      )}
    </div>
  );
}

interface EventRowProps {
  event: ProcessEvent;
  host: string;
  onHandle: () => void;
  onAllow: (allHosts: boolean) => void;
}

function EventRow({ event: e, host, onHandle, onAllow }: EventRowProps) {
  const meta = processFlagMeta[e.kind];
  const suspicious = isSuspicious(e.kind);
  const value = e.kind === "high_mem" ? t("{0}% 内存", e.value.toFixed(0)) : `${e.value.toFixed(0)}% CPU`;
  return (
    <div className="lrow pm-event-row">
      <div style={{ minWidth: 0 }}>
        <div className="lrow-title pm-event-title">
          <Badge tone={meta.tone}>{meta.label}</Badge>
          <span className="ellipsis pm-event-name" title={e.name || undefined}>
            {e.name || `PID ${e.pid}`}
          </span>
          <span className="chip">{host}</span>
        </div>
        <div className="lrow-sub ellipsis mono" title={e.cmdline || e.exe}>
          {e.cmdline || e.exe || t("无法读取可执行文件路径")}
        </div>
        <div className="lrow-sub ellipsis show-sm pm-event-who">
          {e.user || "—"} · PID {e.pid}
          {e.parent && ` · ${e.parent}`}
        </div>
      </div>
      <div className="lrow-meta hide-sm" style={{ textAlign: "left" }}>
        <div>{e.user || "—"}</div>
        <div className="muted">
          PID {e.pid}
          {e.parent && ` · ${e.parent}`}
        </div>
      </div>
      <div className="lrow-meta hide-md">
        {suspicious ? <div>{e.active ? t("运行中") : t("已退出")}</div> : <div>{t("峰值 {0}", value)}</div>}
        <div className="muted" title={e.handled_at ? undefined : meta.desc}>
          {e.handled_at ? t("已处理") : meta.desc}
        </div>
      </div>
      <div className="lrow-meta">
        <div>{ago(e.first_seen)}</div>
        <div className="muted">{e.active ? t("持续中") : t("至 {0}", dateTime(e.last_seen))}</div>
      </div>
      <div className="lrow-actions">
        {suspicious && !e.handled_at && (
          <>
            {(e.name || e.exe) && (
              <>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => onAllow(false)}
                  title={t("只对这台主机放行")}
                >
                  <ShieldPlus size={13} />
                  {t("加入白名单")}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => onAllow(true)}
                  title={t("对全部主机放行")}
                >
                  {t("全部主机")}
                </button>
              </>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              onClick={onHandle}
              title={t("标记为已处理")}
            >
              <CheckCheck size={13} />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function SnapshotModal({
  host,
  onClose,
  onChanged,
}: {
  host: ProcessHost;
  onClose: () => void;
  onChanged: () => void;
}) {
  const confirm = useConfirm();
  const toast = useToast();
  const snap = useApi<ProcessSnapshot>(`/api/processes/hosts/${encodeURIComponent(host.agent_id)}`, 30000);
  const [query, setQuery] = useState("");
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const needle = query.trim().toLowerCase();
  const groups = useMemo(
    () =>
      (snap.data?.groups ?? []).filter(
        (g) =>
          (!onlyFlagged || g.flags.length > 0) &&
          (!needle || `${g.name} ${g.exe} ${g.user} ${g.cmdline}`.toLowerCase().includes(needle)),
      ),
    [snap.data, needle, onlyFlagged],
  );

  const baseline = async (replace: boolean) => {
    const ok = await confirm({
      title: replace ? t("重新建立白名单") : t("保存当前进程为白名单"),
      message: replace
        ? t("先删除这台主机之前由快照生成的白名单，再把当前进程列表保存为白名单。手动添加的规则会保留。")
        : t("把当前进程列表加入这台主机的白名单。从临时目录运行或可执行文件已删除的程序不会加入。"),
      confirm: replace ? t("重新建立") : t("保存"),
      danger: replace,
    });
    if (!ok) return;
    const res = await api.post<{ rules: number }>(
      `/api/processes/hosts/${encodeURIComponent(host.agent_id)}/baseline`,
      {
        replace,
      },
    );
    toast(t("白名单已更新，共 {0} 条", res.rules));
    void snap.reload();
    onChanged();
  };

  const allow = async (g: ProcessGroup) => {
    await api.post("/api/processes/whitelist", {
      agent_id: host.agent_id,
      pattern: literal(g.exe || g.name),
      user: g.user,
      note: t("从进程列表加入"),
    });
    toast(t("已将 {0} 加入白名单", g.name));
    void snap.reload();
    onChanged();
  };

  const s = snap.data;
  return (
    <Modal
      open
      size="wide"
      crumb={t("进程监控")}
      title={host.agent_name}
      onClose={onClose}
      footer={
        <div className="row admin-only" style={{ gap: 8 }}>
          <button type="button" className="btn" onClick={() => baseline(true)} disabled={!s}>
            {t("重新建立白名单")}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => baseline(false)} disabled={!s}>
            <ShieldCheck size={13} />
            {t("保存为白名单")}
          </button>
        </div>
      }
    >
      {!host.features?.processes ? (
        <DeepNotice snippet={processesSnippet}>
          {t(
            "{0} 的 Agent 没有开启进程监控。在该主机的 /etc/acagent/config.yaml 中加入以下配置并重启 acagent：",
            host.agent_name,
          )}
        </DeepNotice>
      ) : !s ? (
        <div className="muted">{snap.error ?? t("加载中…")}</div>
      ) : (
        <div className="pm-snapshot">
          <div className="toolbar">
            <SearchInput value={query} onChange={setQuery} placeholder={t("搜索进程…")} />
            <Switch checked={onlyFlagged} onChange={setOnlyFlagged} label={t("只看有标记的")} />
            <span className="spacer" />
            <span className="muted small">
              {t(
                "{0} 个进程 · {1} 个程序 · {2}{3}",
                s.total,
                s.groups.length,
                ago(s.ts),
                s.truncated ? t(" · 列表不完整") : "",
              )}
            </span>
          </div>
          <div className="list-card pm-list">
            {groups.map((g) => (
              <div key={g.key} className="lrow pm-proc-row">
                <div style={{ minWidth: 0 }}>
                  <div className="lrow-title">
                    <StatusIcon state={g.flags.some(isSuspicious) ? "down" : g.allowed ? "up" : "pending"} />
                    <span className="ellipsis">{g.name}</span>
                    {g.count > 1 && <span className="muted small">×{g.count}</span>}
                    {g.flags.map((f) => (
                      <Badge key={f} tone={processFlagMeta[f].tone}>
                        {processFlagMeta[f].label}
                      </Badge>
                    ))}
                  </div>
                  <div className="lrow-sub ellipsis mono" title={g.cmdline || g.exe}>
                    {g.cmdline || g.exe || "—"}
                  </div>
                </div>
                <div className="lrow-meta hide-sm" style={{ textAlign: "left" }}>
                  <div>{g.user || "—"}</div>
                  <div className="muted">PID {g.pid}</div>
                </div>
                <div className="lrow-meta">
                  <div>{g.cpu.toFixed(1)}%</div>
                  <div className="muted">CPU</div>
                </div>
                <div className="lrow-meta hide-sm">
                  <div>{bytes(g.rss)}</div>
                  <div className="muted">{g.mem_pct.toFixed(1)}%</div>
                </div>
                <div className="lrow-actions">
                  {!g.allowed && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => allow(g)}>
                      <ShieldPlus size={13} />
                      {t("加入白名单")}
                    </button>
                  )}
                </div>
              </div>
            ))}
            {groups.length === 0 && (
              <div className="empty-hint" style={{ padding: 18 }}>
                {t("没有匹配的进程")}
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

function SettingsModal({ agents, onClose, onSaved }: { agents: Agent[]; onClose: () => void; onSaved: () => void }) {
  const current = useApi<ProcessConfig>("/api/processes/config");
  const [cfg, setCfg] = useState<ProcessConfig | null>(null);
  const [dirs, setDirs] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (current.data && !cfg) {
      setCfg(current.data);
      setDirs(current.data.temp_dirs.join("\n"));
    }
  }, [current.data, cfg]);

  const save = async () => {
    if (!cfg) return;
    setSaving(true);
    try {
      await api.put("/api/processes/config", {
        ...cfg,
        temp_dirs: dirs
          .split("\n")
          .map((d) => d.trim())
          .filter(Boolean),
        interval_s: Number(cfg.interval_s),
        cpu_percent: Number(cfg.cpu_percent),
        mem_percent: Number(cfg.mem_percent),
        sustain: Number(cfg.sustain),
      });
      onSaved();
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
      crumb={t("进程监控")}
      title={t("检测设置")}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("取消")}
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={!cfg || saving}>
            {saving ? t("保存中…") : t("保存")}
          </button>
        </>
      }
    >
      {!cfg ? (
        <div className="muted">{t("加载中…")}</div>
      ) : (
        <div className="form">
          <div className="form-section">
            <div className="form-section-title">{t("采集")}</div>
            <div className="full">
              <Switch
                checked={cfg.enabled}
                onChange={(v) => setCfg({ ...cfg, enabled: v })}
                label={t("请求主机上报进程列表")}
                hint={t("主机还需要在本地 Agent 配置中开启 deep.processes 才会上报")}
              />
            </div>
            <div className="full">
              <Switch
                checked={cfg.agents.length === 0}
                onChange={(v) => setCfg({ ...cfg, agents: v ? [] : agents.map((a) => a.id) })}
                label={t("全部主机")}
              />
            </div>
            {cfg.agents.length > 0 && (
              <FieldBlock label={t("主机")} full>
                <CheckList
                  items={agents.map((a) => ({
                    id: a.id,
                    label: a.name,
                    meta: a.host_info.features?.processes ? undefined : t("未开启"),
                  }))}
                  value={cfg.agents}
                  min={1}
                  onChange={(v) => setCfg({ ...cfg, agents: v })}
                />
              </FieldBlock>
            )}
            <Field label={t("上报间隔（秒）")} hint={t("15–3600，主机本地的 min_interval 是下限")}>
              <NumberInput
                min={15}
                max={3600}
                value={cfg.interval_s}
                onChange={(v) => setCfg({ ...cfg, interval_s: v ?? 60 })}
              />
            </Field>
          </div>

          <div className="form-section">
            <div className="form-section-title">{t("可疑程序")}</div>
            <div className="full">
              <Switch
                checked={cfg.auto_baseline}
                onChange={(v) => setCfg({ ...cfg, auto_baseline: v })}
                label={t("首次上报自动保存为白名单")}
                hint={t("关闭后需要在主机列表中手动保存快照，之前不会记录新程序")}
              />
            </div>
            <div className="full">
              <Switch
                checked={cfg.detect_new}
                onChange={(v) => setCfg({ ...cfg, detect_new: v })}
                label={t("记录不在白名单中的新程序")}
              />
            </div>
            <div className="full">
              <Switch
                checked={cfg.detect_temp}
                onChange={(v) => setCfg({ ...cfg, detect_temp: v })}
                label={t("记录从临时目录运行的程序")}
              />
            </div>
            <div className="full">
              <Switch
                checked={cfg.detect_deleted}
                onChange={(v) => setCfg({ ...cfg, detect_deleted: v })}
                label={t("记录可执行文件已被删除的程序")}
                hint={t("常见于挖矿程序和木马，运行后删除自身以躲避检查")}
              />
            </div>
            <Field label={t("临时目录")} hint={t("每行一个前缀；以 * 开头表示路径中包含该片段")} full>
              <textarea className="textarea mono" rows={4} value={dirs} onChange={(e) => setDirs(e.target.value)} />
            </Field>
          </div>

          <div className="form-section">
            <div className="form-section-title">{t("高占用")}</div>
            <Field label={t("CPU 超过（%）")} hint={t("单核满载为 100%，0 表示不检查")}>
              <NumberInput
                min={0}
                max={100000}
                decimal
                value={cfg.cpu_percent}
                onChange={(v) => setCfg({ ...cfg, cpu_percent: v ?? 0 })}
              />
            </Field>
            <Field label={t("内存超过（%）")} hint={t("占主机总内存的比例，0 表示不检查")}>
              <NumberInput
                min={0}
                max={100}
                decimal
                value={cfg.mem_percent}
                onChange={(v) => setCfg({ ...cfg, mem_percent: v ?? 0 })}
              />
            </Field>
            <Field label={t("连续次数")} hint={t("连续多少次上报超过阈值才记录")}>
              <NumberInput min={1} max={60} value={cfg.sustain} onChange={(v) => setCfg({ ...cfg, sustain: v ?? 1 })} />
            </Field>
          </div>
          <span className="field-hint full">{t("需要通知时，在告警中心添加“可疑进程”或“进程高占用”规则。")}</span>
          {error && <div className="error-text full">{error}</div>}
        </div>
      )}
    </Modal>
  );
}

function RuleModal({ hosts, onClose, onSaved }: { hosts: ProcessHost[]; onClose: () => void; onSaved: () => void }) {
  const [rule, setRule] = useState({ agent_id: "", pattern: "", user: "", note: "" });
  const [error, setError] = useState("");

  const save = async () => {
    try {
      await api.post("/api/processes/whitelist", rule);
      onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Modal
      open
      crumb={t("进程白名单")}
      title={t("添加规则")}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("取消")}
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            {t("添加")}
          </button>
        </>
      }
    >
      <div className="form">
        <Field
          label={t("匹配规则")}
          hint={t("带路径时匹配可执行文件（* 不跨目录，/** 匹配整个目录）；不带路径时匹配进程名")}
          full
        >
          <input
            className="input mono"
            value={rule.pattern}
            onChange={(e) => setRule({ ...rule, pattern: e.target.value })}
            placeholder={t("/usr/lib/jvm/** 或 php-fpm*")}
            autoFocus
          />
        </Field>
        <Field label={t("范围")}>
          <select
            className="select"
            value={rule.agent_id}
            onChange={(e) => setRule({ ...rule, agent_id: e.target.value })}
          >
            <option value="">{t("全部主机")}</option>
            {hosts.map((h) => (
              <option key={h.agent_id} value={h.agent_id}>
                {h.agent_name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("用户")} hint={t("留空表示任意用户")}>
          <input className="input" value={rule.user} onChange={(e) => setRule({ ...rule, user: e.target.value })} />
        </Field>
        <Field label={t("备注")} full>
          <input className="input" value={rule.note} onChange={(e) => setRule({ ...rule, note: e.target.value })} />
        </Field>
        {error && <div className="error-text full">{error}</div>}
      </div>
    </Modal>
  );
}
