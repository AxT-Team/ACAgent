import { useEffect, useRef } from "react";
import uPlot from "uplot";

export interface Series {
  label: string;
  color: string;
  values: (number | null)[];
}

interface MetricChartProps {
  times: number[];
  series: Series[];
  height?: number;
  format?: (v: number) => string;
  max?: number;
}

function hexToRgba(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

// MetricChart is a thin wrapper around uPlot styled for the dark theme.
export function MetricChart({ times, series, height = 200, format = (v) => v.toFixed(1), max }: MetricChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const axis = {
      stroke: "#6e7682",
      grid: { stroke: "rgba(255,255,255,0.05)", width: 1 },
      ticks: { show: false },
      font: "11px Inter, system-ui",
    };
    const opts: uPlot.Options = {
      width: el.clientWidth,
      height,
      cursor: { points: { size: 6 } },
      legend: { show: true },
      scales: {
        x: { time: true },
        y: {
          range: (_u, _min, dataMax) => [0, max ?? Math.max(dataMax * 1.15, 1)],
        },
      },
      axes: [axis, { ...axis, size: 64, values: (_u, vals) => vals.map((v) => format(v)) }],
      series: [
        {},
        ...series.map((s) => ({
          label: s.label,
          stroke: s.color,
          width: 1.6,
          fill: hexToRgba(s.color, 0.1),
          points: { show: false },
          value: (_u: uPlot, v: number | null) => (v == null ? "-" : format(v)),
        })),
      ],
    };
    const data = [times.map((t) => t / 1000), ...series.map((s) => s.values)] as uPlot.AlignedData;
    plot.current = new uPlot(opts, data, el);

    const resize = new ResizeObserver(() => {
      plot.current?.setSize({ width: el.clientWidth, height });
    });
    resize.observe(el);
    return () => {
      resize.disconnect();
      plot.current?.destroy();
      plot.current = null;
    };
    // Rebuild only when the series layout changes; data updates use setData.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series.length, height, max]);

  useEffect(() => {
    plot.current?.setData([times.map((t) => t / 1000), ...series.map((s) => s.values)] as uPlot.AlignedData);
  }, [times, series]);

  return <div ref={ref} className="chart" />;
}
