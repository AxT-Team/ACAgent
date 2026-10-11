interface ProgressProps {
  value: number;
  label?: string;
  detail?: string;
}

function colorFor(value: number): string {
  if (value >= 90) {
    return "var(--red)";
  }
  if (value >= 70) {
    return "var(--amber)";
  }
  return "var(--accent)";
}

export function Progress({ value, label, detail }: ProgressProps) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div>
      {label && (
        <div className="meter-label">
          <span>{label}</span>
          <span>{detail ?? `${v.toFixed(1)}%`}</span>
        </div>
      )}
      <div className="progress">
        <span style={{ width: `${v}%`, background: colorFor(v) }} />
      </div>
    </div>
  );
}
