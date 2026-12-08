import { t } from "../../i18n";
export type StatusKind = "up" | "down" | "pending" | "paused" | "offline";

interface StatusIconProps {
  state: StatusKind;
  size?: number;
}

const labels: Record<StatusKind, string> = {
  up: t("正常"),
  down: t("故障"),
  pending: t("等待"),
  paused: t("已暂停"),
  offline: t("离线"),
};

export function StatusIcon({ state, size = 14 }: StatusIconProps) {
  return (
    <svg className={`status-icon ${state}`} width={size} height={size} viewBox="0 0 16 16" role="img">
      <title>{labels[state]}</title>
      {state === "up" && (
        <>
          <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="8" cy="8" r="3" fill="currentColor" />
        </>
      )}
      {state === "down" && (
        <>
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <path d="M5.75 5.75l4.5 4.5M10.25 5.75l-4.5 4.5" stroke="var(--bg)" strokeWidth="1.6" strokeLinecap="round" />
        </>
      )}
      {state === "pending" && (
        <circle
          className="spin"
          style={{ transformBox: "fill-box" }}
          cx="8"
          cy="8"
          r="6.25"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray="2.6 2.3"
        />
      )}
      {state === "paused" && (
        <>
          <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M6.6 5.9v4.2M9.4 5.9v4.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </>
      )}
      {state === "offline" && (
        <circle
          cx="8"
          cy="8"
          r="6.25"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray="0.1 2.9"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

export const statusLabels = labels;
