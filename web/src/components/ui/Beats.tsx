export interface Beat {
  ok: boolean;
  tip?: string;
}

interface BeatsProps {
  items: Beat[];
  size?: number;
  fill?: boolean;
}

// Beats renders the most recent check results as a heartbeat strip, padded
// on the left so the newest result always sits at the right edge.
export function Beats({ items, size = 40, fill }: BeatsProps) {
  const shown = items.slice(-size);
  const padding = Math.max(0, size - shown.length);
  return (
    <div className={`beats ${fill ? "fill" : ""}`}>
      {Array.from({ length: padding }, (_, i) => (
        <span key={`pad-${i}`} />
      ))}
      {shown.map((b, i) => (
        <span key={i} className={b.ok ? "ok" : "fail"} data-tip={b.tip} />
      ))}
    </div>
  );
}
