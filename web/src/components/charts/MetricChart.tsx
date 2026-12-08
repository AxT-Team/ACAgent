import { useEffect, useRef } from "react";
import uPlot from "uplot";
import { cssVar, useTheme } from "../../lib/theme";
import { lang } from "../../i18n";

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
  // bare drops both axes and the grid; values stay readable in the hover tooltip
  bare?: boolean;
}

// Colors are CSS variables so the charts follow the active theme; canvas
// drawing resolves them with cssVar when the chart is (re)built.
export const chartColors = {
  primary: "var(--chart-primary)",
  accent: "var(--accent)",
  muted: "var(--chart-muted)",
};

function withAlpha(color: string, alpha: number): string {
  if (!/^#[0-9a-f]{6}$/i.test(color)) {
    return color;
  }
  const n = parseInt(color.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function timeLabel(seconds: number): string {
  return new Date(seconds * 1000).toLocaleString(lang, {
    hour12: false,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

// xValues prints HH:mm, or MM/DD once the visible range spans several days.
function xValues(u: uPlot, vals: number[]): string[] {
  const span = (u.scales.x.max ?? 0) - (u.scales.x.min ?? 0);
  return vals.map((v) => {
    const d = new Date(v * 1000);
    if (span > 2 * 86400) {
      return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
    }
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  });
}

// buildTip renders the hover tooltip with DOM nodes (no innerHTML).
function buildTip(tip: HTMLDivElement, u: uPlot, idx: number, series: Series[], format: (v: number) => string) {
  tip.replaceChildren();
  const head = document.createElement("div");
  head.className = "t";
  head.textContent = timeLabel(u.data[0][idx]);
  tip.appendChild(head);
  series.forEach((s, i) => {
    const row = document.createElement("div");
    const swatch = document.createElement("span");
    swatch.style.cssText = `display:inline-block;width:8px;height:2px;margin-right:6px;vertical-align:middle;background:${s.color}`;
    const value = u.data[i + 1][idx];
    row.appendChild(swatch);
    row.appendChild(document.createTextNode(`${s.label}  ${value == null ? "-" : format(value)}`));
    tip.appendChild(row);
  });
}

// MetricChart is a thin wrapper around uPlot styled for the console theme.
export function MetricChart({
  times,
  series,
  height = 190,
  format = (v) => v.toFixed(1),
  max,
  bare,
}: MetricChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const theme = useTheme();

  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const tip = document.createElement("div");
    tip.className = "chart-tip";
    tip.style.display = "none";

    // uPlot scales the font for dense screens only when the size is a whole
    // number: "10.5px" would turn into "10.15px" on a 3x phone display.
    const axis = {
      stroke: cssVar("var(--chart-muted)"),
      grid: { stroke: cssVar("var(--chart-grid)"), width: 1 },
      ticks: { show: false },
      font: "11px 'Geist Mono', monospace",
    };
    // the value axis is as wide as its longest label (Geist Mono is ~6.6px a glyph at 11px)
    const ySize = (_u: uPlot, values: string[] | null) =>
      values ? Math.ceil(Math.max(...values.map((v) => v.length), 1) * 6.7) + 14 : 40;
    const opts: uPlot.Options = {
      width: el.clientWidth,
      height,
      legend: { show: false },
      cursor: {
        points: { size: 7, width: 2, fill: cssVar("var(--panel)") },
        y: false,
      },
      scales: {
        x: { time: true },
        y: {
          range: (_u, _min, dataMax) => [0, max ?? Math.max(dataMax * 1.15, 1)],
        },
      },
      axes: bare
        ? [{ show: false }, { show: false }]
        : [
            { ...axis, size: 30, values: xValues },
            { ...axis, size: ySize, values: (_u, vals) => vals.map((v) => format(v)) },
          ],
      series: [
        {},
        ...series.map((s, i) => ({
          label: s.label,
          stroke: cssVar(s.color),
          width: 1.5,
          fill: i === 0 ? withAlpha(cssVar(s.color), 0.08) : undefined,
          points: { show: false },
        })),
      ],
      hooks: {
        setCursor: [
          (u) => {
            const idx = u.cursor.idx;
            const left = u.cursor.left ?? -1;
            if (idx == null || left < 0) {
              tip.style.display = "none";
              return;
            }
            buildTip(tip, u, idx, series, format);
            tip.style.display = "block";
            const overLeft = u.over.offsetLeft;
            const flip = left > u.over.clientWidth - 150;
            tip.style.left = `${overLeft + left + (flip ? -tip.offsetWidth - 12 : 12)}px`;
            tip.style.top = `${u.over.offsetTop + 6}px`;
          },
        ],
      },
    };
    const data = [times.map((t) => t / 1000), ...series.map((s) => s.values)] as uPlot.AlignedData;
    plot.current = new uPlot(opts, data, el);
    el.appendChild(tip);

    const resize = new ResizeObserver(() => {
      plot.current?.setSize({ width: el.clientWidth, height });
    });
    resize.observe(el);
    return () => {
      resize.disconnect();
      plot.current?.destroy();
      plot.current = null;
      tip.remove();
    };
    // Rebuild only when the series layout changes; data updates use setData.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series.length, height, max, bare, theme]);

  useEffect(() => {
    plot.current?.setData([times.map((t) => t / 1000), ...series.map((s) => s.values)] as uPlot.AlignedData);
  }, [times, series]);

  return <div ref={ref} className="chart" style={{ position: "relative" }} />;
}

export function ChartLegend({ series }: { series: { label: string; color: string }[] }) {
  return (
    <div className="chart-legend">
      {series.map((s) => (
        <span key={s.label}>
          <i style={{ background: s.color }} />
          {s.label}
        </span>
      ))}
    </div>
  );
}
