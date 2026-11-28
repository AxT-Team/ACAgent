import type { LatencyData } from "../api/types";

export type LatencyRange = "1h" | "6h" | "24h" | "7d" | "30d";

export const latencyRanges: { value: LatencyRange; label: string }[] = [
  { value: "1h", label: "1h" },
  { value: "6h", label: "6h" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
  { value: "30d", label: "30d" },
];

export function ms(v: number | null | undefined): string {
  if (v == null || v < 0) {
    return "—";
  }
  return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} s` : `${Math.round(v)} ms`;
}

// timed lists the series whose latency means something: push monitors only
// record that a heartbeat arrived.
export function timed(data: LatencyData | null | undefined) {
  return (data?.series ?? []).filter((s) => s.type !== "push");
}

// meanLatency is, per bucket, the mean of the series that have a value.
export function meanLatency(data: LatencyData | null | undefined): (number | null)[] {
  const list = timed(data);
  return (data?.times ?? []).map((_, i) => {
    const vals = list.map((s) => s.avg[i]).filter((v): v is number => v != null);
    return vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null;
  });
}

export function summarize(values: (number | null)[]) {
  const vals = values.filter((v): v is number => v != null);
  if (vals.length === 0) {
    return { avg: -1, max: -1, last: -1 };
  }
  return {
    avg: vals.reduce((a, b) => a + b, 0) / vals.length,
    max: Math.max(...vals),
    last: vals[vals.length - 1],
  };
}

// failureRatio is the share of failed checks in the range, or -1 without checks.
export function failureRatio(data: LatencyData | null | undefined): number {
  let checks = 0;
  let failed = 0;
  for (const s of data?.series ?? []) {
    checks += s.checks.reduce((a, b) => a + b, 0);
    failed += s.failed.reduce((a, b) => a + b, 0);
  }
  return checks === 0 ? -1 : failed / checks;
}
