import { Boxes, Check, Copy, ExternalLink, Globe, Lock, Palette, Pencil, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "../api/client";
import type { Agent, LatencyData, Monitor, StatusGroup } from "../api/types";
import { MetricChart, chartColors } from "../components/charts/MetricChart";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { CheckList } from "../components/ui/CheckList";
import { Empty } from "../components/ui/Empty";
import { Field, FieldBlock } from "../components/ui/Field";
import { Flag } from "../components/ui/Flag";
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
      data-tip={copied ? "已复制" : "复制链接"}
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
      title: `删除分组 ${g.name}`,
      message: "它的公开状态页和自定义域名会立即失效，组内的主机和服务不受影响。",
      confirm: "删除",
      danger: true,
    });
    if (ok) {
      await api.del(`/api/groups/${g.id}`);
      toast(`已删除 ${g.name}`);
      void groups.reload();
    }
  };

  return (
    <div className="page page-wide">
      <div className="page-head page-head-row">
        <div>
          <h1 className="page-title">分组</h1>
          <p className="page-sub">
            共 <b>{list.length}</b> 个分组
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={create}>
            <Plus size={14} />
            新建分组
          </button>
        </div>
      </div>

      <div className="grp-default">
        <span className="set-icon">
          <Globe size={15} />
        </span>
        <div className="set-main">
          <div className="set-name">
            默认状态页
            <a className="mono small muted" href="/status" target="_blank" rel="noreferrer">
              /status
            </a>
          </div>
          <div className="set-sub">
            展示在主机和监控设置中标记为“公开”的 {publicHosts} 台主机和 {publicMons} 项服务
          </div>
        </div>
        <div className="set-actions">
          <button type="button" className="btn btn-sm admin-only" onClick={() => setDesigning({ kind: "default" })}>
            <Palette size={13} />
            外观
          </button>
          <a className="btn btn-ghost btn-icon btn-sm" href="/status" target="_blank" rel="noreferrer" data-tip="打开">
            <ExternalLink size={13} />
          </a>
        </div>
      </div>

      {list.length === 0 && !groups.loading ? (
        <div className="card">
          <Empty
            icon={<Boxes size={16} />}
            title="还没有分组"
            hint="例如按业务或地区建组：组内的主机和服务会汇总到同一个状态页。"
            action={
              <button type="button" className="btn btn-primary" onClick={create}>
                新建分组
              </button>
            }
          />
        </div>
      ) : (
        <div className="grp-grid">
          {list.map((g) => {
            const gh = g.agents.map((id) => hosts.find((a) => a.id === id)).filter((a): a is Agent => !!a);
            const gm = g.monitors.map((id) => mons.find((m) => m.id === id)).filter((m): m is Monitor => !!m);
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
                      data-tip="状态页外观"
                    >
                      <Palette size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon btn-sm"
                      onClick={() => setEditing(g)}
                      data-tip="编辑"
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon btn-sm"
                      onClick={() => remove(g)}
                      data-tip="删除"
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
                      未公开，没有状态页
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
                    {gh.length + gm.length === 0 && <span className="muted small">还没有成员</span>}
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
          onClose={() => setEditing(null)}
          onSaved={(name) => {
            toast(`已保存 ${name}`);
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
  const series = useMemo(() => [{ label: "平均响应", color: chartColors.accent, values }], [values]);
  const stats = summarize(values);

  return (
    <div className="grp-body">
      <div className="grp-nums">
        <div className="grp-num">
          <span className="grp-num-value">{hosts}</span>
          <span className="grp-num-label">主机{offline > 0 && <em className="bad">{offline} 离线</em>}</span>
        </div>
        <div className="grp-num">
          <span className="grp-num-value">{services}</span>
          <span className="grp-num-label">服务{down > 0 && <em className="bad">{down} 故障</em>}</span>
        </div>
        {hasTimed && (
          <div className="grp-num">
            <span className="grp-num-value">
              {stats.avg < 0 ? "—" : Math.round(stats.avg)}
              {stats.avg >= 0 && <small>ms</small>}
            </span>
            <span className="grp-num-label">
              平均响应
              <span className="grp-num-extra">
                {" "}
                · 最高 {ms(stats.max)} · {timed(data.data).length} 项
              </span>
            </span>
          </div>
        )}
        {hasTimed && (
          <select
            className="select select-sm grp-range"
            value={range}
            onChange={(e) => setRange(e.target.value as LatencyRange)}
            aria-label="时间范围"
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
  const t = group.theme ?? {};
  const preset = presets[t.preset ?? ""] ?? presets.default;
  const extras = [t.announcement && "公告", t.css && "CSS", (t.js || t.header_html || t.footer_html) && "代码"].filter(
    Boolean,
  );
  return (
    <div className="grp-theme" data-tip={extras.length ? `已自定义：${extras.join("、")}` : undefined}>
      <span className="preset-swatch mini">
        {preset.swatch.map((c) => (
          <span key={c} style={{ background: t.accent && c === preset.swatch[2] ? t.accent : c }} />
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
  onClose: () => void;
  onSaved: (name: string) => void;
}

function GroupModal({ group, hosts, monitors, onClose, onSaved }: GroupModalProps) {
  const [g, setG] = useState<Partial<StatusGroup>>(group);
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
      crumb="分组"
      title={g.id ? g.name : "新建分组"}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
            {g.id ? "保存" : "创建"}
          </button>
        </>
      }
    >
      <div className="form">
        <div className="form-section">
          <div className="form-section-title">基本信息</div>
          <Field label="名称">
            <input
              className="input"
              value={g.name ?? ""}
              placeholder="亚太节点"
              autoFocus
              onChange={(e) => {
                const name = e.target.value;
                setG({ ...g, name, slug: slugTouched ? g.slug : slugify(name) });
              }}
            />
          </Field>
          <Field label="状态页路径" hint="小写字母、数字和短横线">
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
          <Field label="描述" full hint="显示在状态页标题下方，可留空">
            <textarea
              className="textarea"
              rows={2}
              value={g.description ?? ""}
              onChange={(e) => setG({ ...g, description: e.target.value })}
            />
          </Field>
        </div>

        <div className="form-section">
          <div className="form-section-title">公开访问</div>
          <div className="full">
            <Switch
              checked={!!g.public}
              onChange={(v) => setG({ ...g, public: v })}
              label="公开状态页"
              hint="关闭后路径和自定义域名都无法访问"
            />
          </div>
          <Field
            label="自定义域名"
            full
            hint={
              <>
                可选。把该域名解析到本服务（或在反向代理中转发到它），访问 <span className="mono">https://域名</span>{" "}
                即直接显示此状态页，不需要带路径；该域名下不提供控制台和管理 API。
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
          <div className="form-section-title">成员</div>
          <FieldBlock label={`主机 · 已选 ${g.agents?.length ?? 0}`} full>
            <CheckList
              items={hosts.map((a) => ({
                id: a.id,
                label: a.name,
                icon: <OsIcon os={a.host_info.os} platform={a.host_info.platform} size={14} />,
                meta: a.group && (
                  <>
                    <Flag region={a.group} size={10} />
                    {a.group}
                  </>
                ),
              }))}
              value={g.agents ?? []}
              onChange={(ids) => setG({ ...g, agents: ids })}
              empty="还没有接入主机"
            />
          </FieldBlock>
          <FieldBlock label={`服务 · 已选 ${g.monitors?.length ?? 0}`} full>
            <CheckList
              items={monitors.map((m) => {
                const T = monitorTypeMeta[m.type];
                return { id: m.id, label: m.name, icon: <T.icon size={14} className="cz-svc-icon" />, meta: T.label };
              })}
              value={g.monitors ?? []}
              onChange={(ids) => setG({ ...g, monitors: ids })}
              empty="还没有监控项"
            />
          </FieldBlock>
        </div>
        {error && <div className="error-text full">{error}</div>}
      </div>
    </Modal>
  );
}
