import type { ReactNode } from "react";
import type { Tone } from "./StatCard";

interface BadgeProps {
  tone?: Tone;
  dot?: boolean;
  pulse?: boolean;
  children: ReactNode;
}

export function Badge({ tone = "gray", dot, pulse, children }: BadgeProps) {
  return (
    <span className={`badge tone-${tone}`}>
      {dot && <span className={`dot ${pulse ? "pulse" : ""}`} />}
      {children}
    </span>
  );
}

export function OnlineBadge({ online }: { online: boolean }) {
  return online ? (
    <Badge tone="green" dot pulse>
      在线
    </Badge>
  ) : (
    <Badge tone="red" dot>
      离线
    </Badge>
  );
}

const monitorStates: Record<string, { tone: Tone; label: string }> = {
  up: { tone: "green", label: "正常" },
  down: { tone: "red", label: "故障" },
  pending: { tone: "amber", label: "等待" },
};

export function MonitorBadge({ state, enabled = true }: { state: string; enabled?: boolean }) {
  if (!enabled) {
    return <Badge tone="gray">已暂停</Badge>;
  }
  const s = monitorStates[state] ?? monitorStates.pending;
  return (
    <Badge tone={s.tone} dot pulse={state === "up"}>
      {s.label}
    </Badge>
  );
}
