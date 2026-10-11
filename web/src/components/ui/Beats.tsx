interface BeatsProps {
  results: boolean[];
  size?: number;
}

// Beats renders the last N check results as a heartbeat bar.
export function Beats({ results, size = 40 }: BeatsProps) {
  const padded: (boolean | null)[] = [...Array(Math.max(0, size - results.length)).fill(null), ...results.slice(-size)];
  return (
    <div className="beats">
      {padded.map((ok, i) => (
        <span key={i} className={ok === null ? "" : ok ? "ok" : "fail"} />
      ))}
    </div>
  );
}
