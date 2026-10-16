import type { ReactNode } from "react";

export type Tone = "blue" | "green" | "red" | "amber" | "violet" | "gray";

interface StatCardProps {
  label: string;
  caption?: string;
  value: ReactNode;
  unit?: string;
  hint?: ReactNode;
  pill?: ReactNode;
  pillTone?: Tone;
  inverse?: boolean;
}

export function StatCard({ label, caption, value, unit, hint, pill, pillTone = "gray", inverse }: StatCardProps) {
  return (
    <div className={`stat ${inverse ? "inverse" : ""}`}>
      <div className="stat-top">
        <span className="stat-label">{label}</span>
        {caption && <span className="stat-caption">{caption}</span>}
      </div>
      <div className="stat-value">
        {value}
        {unit && <small>{unit}</small>}
      </div>
      <div className="stat-hint">
        {pill !== undefined && <span className={`pill tone-${pillTone}`}>{pill}</span>}
        <span className="ellipsis">{hint}</span>
      </div>
    </div>
  );
}
