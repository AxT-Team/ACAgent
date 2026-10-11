import type { ReactNode } from "react";

export type Tone = "blue" | "green" | "red" | "amber" | "violet" | "gray";

interface StatCardProps {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  unit?: string;
  hint?: ReactNode;
  tone?: Tone;
}

export function StatCard({ icon, label, value, unit, hint, tone = "blue" }: StatCardProps) {
  return (
    <div className="card stat">
      <div className={`icon-box tone-${tone}`}>{icon}</div>
      <div style={{ minWidth: 0 }}>
        <div className="stat-label">{label}</div>
        <div className="stat-value">
          {value}
          {unit && <small>{unit}</small>}
        </div>
        {hint && <div className="stat-hint ellipsis">{hint}</div>}
      </div>
    </div>
  );
}
