import {
  Activity,
  ArrowLeft,
  CalendarClock,
  Clock,
  Eraser,
  Gauge,
  Pencil,
  Server,
  ShieldCheck,
  Timer,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import type { Agent, LatencyData, Monitor } from "../api/types";
import { ChartLegend, MetricChart, chartColors, type Series } from "../components/charts/MetricChart";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { Beats } from "../components/ui/Beats";
import { Fact } from "../components/ui/Fact";
import { Segmented } from "../components/ui/Field";
import { StatusIcon, statusLabels } from "../components/ui/StatusIcon";
import { useApi } from "../hooks/useApi";
import { useLive } from "../hooks/useLive";
import { ago, dateTime, uptimePct } from "../lib/format";
import { failureRatio, latencyRanges, ms, summarize, type LatencyRange } from "../lib/latency";
import { monitorTarget, monitorTypeMeta } from "../lib/monitorTypes";
import { beatsOf, monitorKind } from "../lib/status";
import { MonitorModal } from "./Monitors";
import { t } from "../i18n";

const DAY = 86_400_000;

interface SummaryStatProps {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  unit?: string;
  foot: string;
  color?: string;
}

function SummaryStat({ icon, label, value, unit, foot, color }: SummaryStatProps) {
  return (
    <div className="md-stat">
      <div className="md-stat-label">
        {icon}
        {label}
      </div>
      <div className="md-stat-value" style={color ? { color } : undefined}>
        {value}
        {unit && <span className="md-stat-unit">{unit}</span>}
      </div>
      <div className="md-stat-foot ellipsis">{foot}</div>
    </div>
  );
}

export function MonitorDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const toast = useToast();
  const live = useLive();
  const monitors = useApi<Monitor[]>("/api/monitors", 15000);
  const agents = useApi<Agent[]>("/api/agents");
  const [range, setRange] = useState<LatencyRange>("24h");
  const latency = useApi<LatencyData>(`/api/monitors/${id}/latency?range=${range}`, 60000);
  const [editing, setEditing] = useState(false);

  const series = latency.data?.series[0];
  const times = latency.data?.times ?? [];
  const chart: Series[] = useMemo(
    () => (series ? [{ label: t("响应时间"), color: chartColors.accent, values: series.avg }] : []),
    [series],
  );

  const m = monitors.data?.find((x) => x.id === Number(id));
  if (!m) {
    return (
      <div className="page muted">{monitors.loading ? t("加载中…") : (monitors.error ?? t("监控项不存在或已被删除"))}</div>
    );
  }
  const status = live.monitors[m.id] ?? m.status;
  const kind = monitorKind(m, status);
  const T = monitorTypeMeta[m.type];
  const stats = summarize(series?.avg ?? []);
  const failRatio = failureRatio(latency.data);
  const executor =
    m.executor === "server" ? t("面板服务器") : (agents.data?.find((a) => a.id === m.executor)?.name ?? m.executor);
  const certDays = status.last?.cert_expire ? Math.floor((status.last.cert_expire * 1000 - Date.now()) / DAY) : null;
  const isPush = m.type === "push";

  const remove = async () => {
    const ok = await confirm({
      title: t("删除 {0}", m.name),
      message: t("监控项和它的全部检查记录都会被删除。"),
      confirm: t("删除"),
      danger: true,
    });
    if (ok) {
      await api.del(`/api/monitors/${m.id}`);
      toast(t("已删除 {0}", m.name));
      navigate("/monitors");
    }
  };

  const clear = async () => {
    const ok = await confirm({
      title: t("清空 {0} 的检查记录", m.name),
      message: t("心跳条、可用率和响应时间都会从零开始，监控项和设置保留。此操作无法撤销。"),
      confirm: t("清空"),
      danger: true,
    });
    if (ok) {
      await api.del(`/api/monitors/${m.id}/results`);
      toast(t("已清空 {0} 的检查记录", m.name));
      void monitors.reload();
      void latency.reload();
    }
  };

  const recent = [...m.recent].reverse().slice(0, 12);

  return (
    <div className="page">
      <Link to="/monitors" className="back-link">
        <ArrowLeft size={13} />
        {t("可用性监控")}
      </Link>
      <div className="detail-head md-head">
        <div className="md-head-main">
          <div className="row" style={{ gap: 12 }}>
            <StatusIcon state={kind} size={18} />
            <h1 className="page-title ellipsis">{m.name}</h1>
          </div>
          <p className="page-sub mono ellipsis">{monitorTarget(m)}</p>
        </div>
        <div className="page-actions admin-only">
          <button type="button" className="btn btn-icon" onClick={() => setEditing(true)} title={t("编辑监控")}>
            <Pencil size={14} />
          </button>
          <button type="button" className="btn btn-icon" onClick={clear} title={t("清空检查记录")}>
            <Eraser size={14} />
          </button>
          <button type="button" className="btn btn-danger btn-icon" onClick={remove} title={t("删除监控")}>
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      <section className="detail-summary" aria-label={t("监控信息")}>
        <dl className="facts">
          <Fact icon={<StatusIcon state={kind} />} label={t("当前状态")}>
            <span style={kind === "down" ? { color: "var(--red)" } : undefined}>{statusLabels[kind]}</span>
            {status.since > 0 && <span className="muted fact-extra"> {t("· {0}起", ago(status.since))}</span>}
          </Fact>
          <Fact icon={<T.icon size={15} />} label={t("检查方式")}>
            {T.label}
            {m.type === "http" && <span className="muted fact-extra"> · {m.spec.method || "GET"}</span>}
          </Fact>
          <Fact icon={<Server size={15} />} label={t("执行节点")}>
            {executor}
          </Fact>
          <Fact icon={<Clock size={15} />} label={t("最近检查")}>
            {status.last ? ago(status.last.ts) : <span className="muted">{t("尚未检查")}</span>}
          </Fact>
        </dl>
      </section>

      <section className="md-summary" aria-label={t("检查概况")}>
        <div className="md-stats">
          <SummaryStat
            icon={<Timer size={13} />}
            label={t("当前响应")}
            value={isPush ? "—" : status.last?.ok ? status.last.latency_ms : "—"}
            unit={!isPush && status.last?.ok ? "ms" : undefined}
            foot={status.last ? t("{0}检查", ago(status.last.ts)) : t("等待第一次检查")}
          />
          <SummaryStat
            icon={<Gauge size={13} />}
            label={t("平均响应 · {0}", range)}
            value={isPush ? "—" : stats.avg < 0 ? "—" : Math.round(stats.avg)}
            unit={!isPush && stats.avg >= 0 ? "ms" : undefined}
            foot={isPush ? t("Push 监控不记录延迟") : t("最高 {0}", ms(stats.max))}
          />
          <SummaryStat
            icon={<Activity size={13} />}
            label={t("可用率 · 24h")}
            value={uptimePct(m.uptime_24h).replace("%", "")}
            unit="%"
            foot={t("7 天 {0}", uptimePct(m.uptime_7d))}
          />
          {m.type === "tls" && certDays !== null ? (
            <SummaryStat
              icon={<ShieldCheck size={13} />}
              label={t("证书剩余")}
              value={certDays}
              unit={t("天")}
              color={certDays <= (m.spec.warn_days ?? 14) ? "var(--amber)" : undefined}
              foot={t("{0} 到期", dateTime(status.last!.cert_expire * 1000))}
            />
          ) : (
            <SummaryStat
              icon={<CalendarClock size={13} />}
              label={t("失败检查 · {0}", range)}
              value={failRatio < 0 ? "—" : (failRatio * 100).toFixed(failRatio > 0 && failRatio < 0.01 ? 2 : 1)}
              unit={failRatio < 0 ? undefined : "%"}
              color={failRatio > 0.05 ? "var(--red)" : undefined}
              foot={t("共 {0} 次检查", (series?.checks ?? []).reduce((a, b) => a + b, 0))}
            />
          )}
        </div>
        <div className="md-beats">
          <div className="md-beats-head">
            <span>{t("最近检查")}</span>
            <span className="md-beats-legend">
              <i className="ok" />
              {t("正常")}
              <i className="fail" />
              {t("故障")}
            </span>
          </div>
          <Beats items={beatsOf(m.recent)} size={Math.min(60, m.recent.length) || 30} fill />
        </div>
      </section>

      <div className="section-head hd-range-head">
        <div className="section-title">
          {t("响应时间")}
          <span className="muted">
            <T.icon size={11} style={{ verticalAlign: -1, marginRight: 4 }} />
            {T.label}
          </span>
        </div>
        <Segmented options={latencyRanges} value={range} onChange={setRange} />
      </div>
      <section className="chart-flat">
        <header className="chart-flat-head">
          <span className="chart-flat-title">{t("平均响应时间")}</span>
          <ChartLegend series={chart} />
        </header>
        {isPush ? (
          <div className="chart-empty">{t("Push 监控只记录是否收到心跳，没有响应时间")}</div>
        ) : (
          <MetricChart times={times} series={chart} height={240} format={(v) => ms(v)} />
        )}
      </section>

      <div className="section-head">
        <div className="section-title">
          {t("最近检查")}
          <span className="muted">{recent.length}</span>
        </div>
      </div>
      <div className="list-card">
        {recent.length === 0 ? (
          <div className="chart-empty">{t("还没有检查记录")}</div>
        ) : (
          recent.map((r) => (
            <div key={r.ts} className="lrow check-row">
              <div className="lrow-title">
                <StatusIcon state={r.ok ? "up" : "down"} />
                <span className="mono">{dateTime(r.ts)}</span>
              </div>
              <div className={`ellipsis ${r.ok ? "muted" : ""}`} style={r.ok ? undefined : { color: "var(--red)" }}>
                {r.ok ? (r.status_code ? `HTTP ${r.status_code}` : t("正常")) : r.error || t("失败")}
              </div>
              <div className="lrow-meta">{r.ok && !isPush ? `${r.latency_ms} ms` : "—"}</div>
            </div>
          ))
        )}
      </div>

      {editing && (
        <MonitorModal
          monitor={m}
          agents={agents.data ?? []}
          onClose={() => setEditing(false)}
          onSaved={(name) => {
            toast(t("已保存 {0}", name));
            void monitors.reload();
          }}
        />
      )}
    </div>
  );
}
