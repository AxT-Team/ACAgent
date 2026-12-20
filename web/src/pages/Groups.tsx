import { Boxes, Check, Layers, Copy, ExternalLink, Globe, Lock, Palette, Pencil, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "../api/client";
import type { Agent, LatencyData, Monitor, StatusGroup } from "../api/types";
import { MetricChart, chartColors } from "../components/charts/MetricChart";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { CheckList } from "../components/ui/CheckList";
import { Empty } from "../components/ui/Empty";
import { Field, FieldBlock } from "../components/ui/Field";
import { HostRegion, hostRegion } from "../components/ui/Flag";
import { OsIcon } from "../components/ui/Glyphs";
import { Modal } from "../components/ui/Modal";
import { Switch } from "../components/ui/Switch";
import { useApi } from "../hooks/useApi";
import { mergeAgents, useLive } from "../hooks/useLive";
import { latencyRanges, meanLatency, ms, summarize, timed, type LatencyRange } from "../lib/latency";
import { monitorTypeMeta } from "../lib/monitorTypes";
import { monitorKind } from "../lib/status";
import { presets } from "../lib/statusTheme";
import { StatusDesigner, type DesignTarget } from "./StatusDesigner";
import { t } from "../i18n";
import { tx } from "../i18n/tx";

const statusURL = (slug: string) => `${window.location.origin}/status/${slug}`;

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function CopyLink({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="grp-link-btn"
      data-tip={copied ? t("已复制") : t("复制链接")}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1400);
      }}
    >
      {copied ? <Check size={13} /> : <Copy size={13} />}
    </button>
  );
}

export function GroupsPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const live = useLive();
  const groups = useApi<StatusGroup[]>("/api/groups");
  const agents = useApi<Agent[]>("/api/agents", 30000);
  const monitors = useApi<Monitor[]>("/api/monitors", 30000);
  const [editing, setEditing] = useState<Partial<StatusGroup> | null>(null);
  const [designing, setDesigning] = useState<DesignTarget | null>(null);

  const hosts = mergeAgents(agents.data, live);
  const mons = (monitors.data ?? []).map((m) => ({ ...m, status: live.monitors[m.id] ?? m.status }));
  const list = groups.data ?? [];
  const create = () =>
    setEditing({ name: "", slug: "", description: "", domain: "", public: true, agents: [], monitors: [], theme: {} });
  const publicHosts = hosts.filter((a) => a.public).length;
  const publicMons = mons.filter((m) => m.public).length;

  const remove = async (g: StatusGroup) => {
    const ok = await confirm({
      title: t("删除分组 {0}", g.name),
      message: t("它的公开状态页和自定义域名会立即失效，组内的主机和服务不受影响。"),
      confirm: t("删除"),
      danger: true,
    });
    if (ok) {
      await api.del(`/api/groups/${g.id}`);
      toast(t("已删除 {0}", g.name));
      void groups.reload();
    }
  };

  return (
    <div className="page page-wide">
      <div className="page-head page-head-row">
        <div>
          <h1 className="page-title">{t("分组&状态页")}</h1>
          <p className="page-sub">{tx("共 {0} 个分组", <b>{list.length}</b>)}</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={create}>
            <Plus size={14} />
            {t("新建分组")}
          </button>
        </div>
      </div>

      <div className="grp-default">
        <span className="set-icon">
          <Globe size={15} />
        </span>
        <div className="set-main">
          <div className="set-name">
            {t("默认状态页")}
            <a className="mono small muted" href="/status" target="_blank" rel="noreferrer">
              /status
            </a>
          </div>
          <div className="set-sub">
            {t("展示在主机和监控设置中标记为“公开”的 {0} 台主机和 {1} 项服务", publicHosts, publicMons)}
          </div>
        </div>
        <div className="set-actions">
          <button type="button" className="btn btn-sm admin-only" onClick={() => setDesigning({ kind: "default" })}>
            <Palette size={13} />
            {t("外观")}
          </button>
          <a
            className="btn btn-ghost btn-icon btn-sm"
            href="/status"
            target="_blank"
            rel="noreferrer"
            data-tip={t("打开")}
          >
            <ExternalLink size={13} />
          </a>
        </div>
      </div>

      {list.length === 0 && !groups.loading ? (
        <div className="card">
          <Empty
            icon={<Boxes size={16} />}
            title={t("还没有分组")}
            hint={t("例如按业务或地区建组：组内的主机和服务会汇总到同一个状态页。")}
            action={
              <button type="button" className="btn btn-primary" onClick={create}>
                {t("新建分组")}
              </button>
            }
          />
        </div>
      ) : (
        <div className="grp-grid">
          {list.map((g) => {
            const kids = (g.groups ?? []).map((id) => list.find((x) => x.id === id)).filter((x) => !!x);
            const agentIds = [...new Set([...g.agents, ...kids.flatMap((k) => k.agents)])];
            const monitorIds = [...new Set([...g.monitors, ...kids.flatMap((k) => k.monitors)])];
            const gh = agentIds.map((id) => hosts.find((a) => a.id === id)).filter((a): a is Agent => !!a);
            const gm = monitorIds.map((id) => mons.find((m) => m.id === id)).filter((m): m is Monitor => !!m);
            const offline = gh.filter((a) => !a.state.online).length;
            const down = gm.filter((m) => monitorKind(m, m.status) === "down").length;
            const problems = offline + down;
            return (
              <article key={g.id} className="grp-card">
                <header className="grp-head">
                  <div className="grp-title">
                    <span className={`grp-dot ${problems ? "bad" : ""}`} />
                    <span className="ellipsis">{g.name}</span>
                  </div>
                  <div className="grp-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon btn-sm"
                      onClick={() => setDesigning({ kind: "group", group: g })}
                      data-tip={t("状态页外观")}
                    >
                      <Palette size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon btn-sm"
                      onClick={() => setEditing(g)}
                      data-tip={t("编辑")}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon btn-sm"
                      onClick={() => remove(g)}
                      data-tip={t("删除")}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </header>
                {g.description && <p className="grp-desc">{g.description}</p>}
                <div className="grp-sub">
                  {g.public ? (
                    <div className="grp-links">
                      <a className="mono ellipsis" href={`/status/${g.slug}`} target="_blank" rel="noreferrer">
                        /status/{g.slug}
                      </a>
                      <CopyLink text={statusURL(g.slug)} />
                      {g.domain && (
                        <>
                          <span className="grp-sep" />
                          <a className="mono ellipsis" href={`https://${g.domain}`} target="_blank" rel="noreferrer">
                            {g.domain}
                          </a>
                          <CopyLink text={`https://${g.domain}`} />
                        </>
                      )}
                    </div>
                  ) : (
                    <span className="grp-private">
                      <Lock size={12} />
                      {t("未公开，没有状态页")}
                    </span>
                  )}
                  <ThemeChip group={g} />
                </div>

                <GroupBody
                  groupId={g.id}
                  hosts={gh.length}
                  offline={offline}
                  services={gm.length}
                  down={down}
                  timed={gm.some((m) => m.type !== "push")}
                />

                <footer className="grp-foot">
                  <div className="grp-members">
                    {kids.map((k) => (
                      <span key={`g-${k.id}`} className="grp-member" data-tip={t("包含的分组")}>
                        <Layers size={12} />
                        <span className="ellipsis">{k.name}</span>
                      </span>
                    ))}
                    {gh.map((a) => (
                      <span key={a.id} className={`grp-member ${a.state.online ? "" : "off"}`}>
                        <OsIcon os={a.host_info.os} platform={a.host_info.platform} size={12} />
                        <span className="ellipsis">{a.name}</span>
                      </span>
                    ))}
                    {gm.map((m) => {
                      const T = monitorTypeMeta[m.type];
                      return (
                        <span key={m.id} className={`grp-member mon ${monitorKind(m, m.status)}`}>
                          <T.icon size={12} />
                          <span className="ellipsis">{m.name}</span>
                        </span>
                      );
                    })}
                    {gh.length + gm.length + kids.length === 0 && <span className="muted small">{t("还没有成员")}</span>}
                  </div>
                </footer>
              </article>
            );
          })}
        </div>
      )}

      {editing && (
        <GroupModal
          group={editing}
          hosts={hosts}
          monitors={mons}
          groups={list}
          onClose={() => setEditing(null)}
          onSaved={(name) => {
            toast(t("已保存 {0}", name));
            void groups.reload();
          }}
        />
      )}
      {designing && (
        <StatusDesigner target={designing} onClose={() => setDesigning(null)} onSaved={() => void groups.reload()} />
      )}
    </div>
  );
}

interface GroupBodyProps {
  groupId: number;
  hosts: number;
  offline: number;
  services: number;
  down: number;
  timed: boolean;
}

// GroupBody is the numbers row and the mean response time chart of a group.
function GroupBody({ groupId, hosts, offline, services, down, timed: hasTimed }: GroupBodyProps) {
  const [range, setRange] = useState<LatencyRange>("24h");
  const data = useApi<LatencyData>(hasTimed ? `/api/groups/${groupId}/latency?range=${range}` : null, 60000);
  const values = useMemo(() => meanLatency(data.data), [data.data]);
  const series = useMemo(() => [{ label: t("平均响应"), color: chartColors.accent, values }], [values]);
  const stats = summarize(values);

  return (
    <div className="grp-body">
      <div className="grp-nums">
        <div className="grp-num">
          <span className="grp-num-value">{hosts}</span>
          <span className="grp-num-label">
            {t("主机")}
            {offline > 0 && <em className="bad">{t("{0} 离线", offline)}</em>}
          </span>
        </div>
        <div className="grp-num">
          <span className="grp-num-value">{services}</span>
          <span className="grp-num-label">
            {t("服务")}
            {down > 0 && <em className="bad">{t("{0} 故障", down)}</em>}
          </span>
        </div>
        {hasTimed && (
          <div className="grp-num">
            <span className="grp-num-value">
              {stats.avg < 0 ? "—" : Math.round(stats.avg)}
              {stats.avg >= 0 && <small>ms</small>}
            </span>
            <span className="grp-num-label">
              {t("平均响应")}
              <span className="grp-num-extra">{t(" · 最高 {0} · {1} 项", ms(stats.max), timed(data.data).length)}</span>
            </span>
          </div>
        )}
        {hasTimed && (
          <select
            className="select select-sm grp-range"
            value={range}
            onChange={(e) => setRange(e.target.value as LatencyRange)}
            aria-label={t("时间范围")}
          >
            {latencyRanges.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        )}
      </div>
      {hasTimed && data.data && (
        <div className="grp-chart">
          <MetricChart times={data.data.times} series={series} height={96} format={(v) => ms(v)} bare />
        </div>
      )}
    </div>
  );
}

// ThemeChip summarizes a group's status page look on its card.
function ThemeChip({ group }: { group: StatusGroup }) {
  const th = group.theme ?? {};
  const preset = presets[th.preset ?? ""] ?? presets.default;
  const extras = [
    th.announcement && t("公告"),
    th.css && "CSS",
    (th.js || th.header_html || th.footer_html) && t("代码"),
  ].filter(Boolean);
  return (
    <div className="grp-theme" data-tip={extras.length ? t("已自定义：{0}", extras.join(t("、"))) : undefined}>
      <span className="preset-swatch mini">
        {preset.swatch.map((c) => (
          <span key={c} style={{ background: th.accent && c === preset.swatch[2] ? th.accent : c }} />
        ))}
      </span>
      <span>{preset.label}</span>
    </div>
  );
}

interface GroupModalProps {
  group: Partial<StatusGroup>;
  hosts: Agent[];
  monitors: Monitor[];
  groups: StatusGroup[];
  onClose: () => void;
  onSaved: (name: string) => void;
}

function GroupModal({ group, hosts, monitors, groups, onClose, onSaved }: GroupModalProps) {
  const [g, setG] = useState<Partial<StatusGroup>>(group);
  const parent = group.id ? groups.find((x) => x.groups?.includes(group.id!)) : undefined;
  const [slugTouched, setSlugTouched] = useState(!!group.id);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      if (g.id) {
        await api.put(`/api/groups/${g.id}`, g);
      } else {
        await api.post("/api/groups", g);
      }
      onSaved(g.name ?? "");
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
      size="wide"
      crumb={t("分组")}
      title={g.id ? g.name : t("新建分组")}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("取消")}
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
            {g.id ? t("保存") : t("创建")}
          </button>
        </>
      }
    >
      <div className="form">
        <div className="form-section">
          <div className="form-section-title">{t("基本信息")}</div>
          <Field label={t("名称")}>
            <input
              className="input"
              value={g.name ?? ""}
              placeholder={t("亚太节点")}
              autoFocus
              onChange={(e) => {
                const name = e.target.value;
                setG({ ...g, name, slug: slugTouched ? g.slug : slugify(name) });
              }}
            />
          </Field>
          <Field label={t("状态页路径")} hint={t("小写字母、数字和短横线")}>
            <span className="input-prefix">
              <span>/status/</span>
              <input
                className="input"
                value={g.slug ?? ""}
                placeholder="apac"
                onChange={(e) => {
                  setSlugTouched(true);
                  setG({ ...g, slug: e.target.value.toLowerCase() });
                }}
              />
            </span>
          </Field>
          <Field label={t("描述")} full hint={t("显示在状态页标题下方，可留空")}>
            <textarea
              className="textarea"
              rows={2}
              value={g.description ?? ""}
              onChange={(e) => setG({ ...g, description: e.target.value })}
            />
          </Field>
        </div>

        <div className="form-section">
          <div className="form-section-title">{t("公开访问")}</div>
          <div className="full">
            <Switch
              checked={!!g.public}
              onChange={(v) => setG({ ...g, public: v })}
              label={t("公开状态页")}
              hint={t("关闭后路径和自定义域名都无法访问")}
            />
          </div>
          <Field
            label={t("自定义域名")}
            full
            hint={
              <>
                {tx(
                  "可选。把该域名解析到本服务，或在反向代理中直接转发到本服务并保留原域名（Host），访问 {0} 即直接显示此状态页，不需要带路径；该域名下不提供控制台和管理 API。",
                  <span className="mono">{t("https://域名")}</span>,
                )}
              </>
            }
          >
            <input
              className="input mono"
              value={g.domain ?? ""}
              placeholder="status.example.com"
              disabled={!g.public}
              onChange={(e) => setG({ ...g, domain: e.target.value })}
            />
          </Field>
        </div>

        <div className="form-section">
          <div className="form-section-title">{t("成员")}</div>
          <FieldBlock label={t("主机 · 已选 {0}", g.agents?.length ?? 0)} full>
            <CheckList
              items={hosts.map((a) => ({
                id: a.id,
                label: a.name,
                icon: <OsIcon os={a.host_info.os} platform={a.host_info.platform} size={14} />,
                meta: (a.group || hostRegion(a)) && <HostRegion agent={a} size={10} />,
              }))}
              value={g.agents ?? []}
              onChange={(ids) => setG({ ...g, agents: ids })}
              empty={t("还没有接入主机")}
            />
          </FieldBlock>
          <FieldBlock label={t("服务 · 已选 {0}", g.monitors?.length ?? 0)} full>
            <CheckList
              items={monitors.map((m) => {
                const T = monitorTypeMeta[m.type];
                return { id: m.id, label: m.name, icon: <T.icon size={14} className="cz-svc-icon" />, meta: T.label };
              })}
              value={g.monitors ?? []}
              onChange={(ids) => setG({ ...g, monitors: ids })}
              empty={t("还没有监控项")}
            />
          </FieldBlock>
          <FieldBlock
            label={t("分组 · 已选 {0}", g.groups?.length ?? 0)}
            full
            hint={
              parent
                ? t("已被“{0}”包含，不能再包含分组", parent.name)
                : t("包含的分组在状态页上折叠成一行，显示汇总可用率，展开可看各项服务。只支持一层：包含了其他分组的分组不能再被包含")
            }
          >
            <CheckList
              items={
                parent
                  ? []
                  : groups
                      .filter((x) => x.id !== g.id && !x.groups?.length)
                      .map((x) => ({
                        id: x.id,
                        label: x.name,
                        icon: <Layers size={14} />,
                        meta: t("{0} 项服务", x.monitors.length),
                      }))
              }
              value={g.groups ?? []}
              onChange={(ids) => setG({ ...g, groups: ids })}
              empty={parent ? t("不能包含分组") : t("没有可包含的分组")}
            />
          </FieldBlock>
        </div>
        {error && <div className="error-text full">{error}</div>}
      </div>
    </Modal>
  );
}
