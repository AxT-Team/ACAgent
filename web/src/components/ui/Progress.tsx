import type { ReactNode } from "react";

function colorFor(value: number): string {
  if (value >= 90) {
    return "var(--red)";
  }
  if (value >= 75) {
    return "var(--amber)";
  }
  return "var(--text)";
}

function clamp(value: number): number {
  return Math.max(0, Math.min(100, value));
}

export function Track({ value }: { value: number }) {
  return (
    <div className="meter-track">
      <div className="meter-fill" style={{ width: `${clamp(value)}%`, background: colorFor(value) }} />
    </div>
  );
}

interface ProgressProps {
  label: string;
  value: number;
  detail?: ReactNode;
}

export function Progress({ label, value, detail }: ProgressProps) {
  return (
    <div className="meter">
      <div className="meter-head">
        <span className="ellipsis">{label}</span>
        <b>{value.toFixed(1)}%</b>
      </div>
      <Track value={value} />
      {detail && <div className="meter-detail">{detail}</div>}
    </div>
  );
}
