import type { Monitor, MonitorResult, MonitorStatus } from "../api/types";
import type { Beat } from "../components/ui/Beats";
import type { StatusKind } from "../components/ui/StatusIcon";
import { clock } from "./format";
import { t } from "../i18n";

export function monitorKind(m: Monitor, status: MonitorStatus): StatusKind {
  if (!m.enabled) {
    return "paused";
  }
  if (status.state === "up") {
    return "up";
  }
  if (status.state === "down") {
    return "down";
  }
  return "pending";
}

function shorten(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export function beatsOf(results: MonitorResult[]): Beat[] {
  return results.map((r) => ({
    ok: r.ok,
    tip: `${clock(r.ts)}  ${r.ok ? `${r.latency_ms} ms` : shorten(r.error || t("失败"), 36)}`,
  }));
}
