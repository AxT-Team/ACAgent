interface SparklineProps {
  values: number[];
  width?: number;
  height?: number;
  max?: number;
  fluid?: boolean;
}

export function Sparkline({ values, width = 84, height = 24, max, fluid }: SparklineProps) {
  const style = fluid ? { width: "100%" } : undefined;
  if (values.length < 2) {
    return (
      <svg className="spark" width={width} height={height} style={style}>
        <line className="baseline" x1="0" x2={width} y1={height - 1} y2={height - 1} />
      </svg>
    );
  }

  const top = max ?? Math.max(...values, 1);
  const step = width / (values.length - 1);
  const points = values.map((v, i) => {
    const y = height - 1 - (Math.min(v, top) / top) * (height - 2);
    return [i * step, y] as const;
  });
  const line = points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const area = `${line} L${width} ${height} L0 ${height} Z`;
  const [lastX, lastY] = points[points.length - 1];

  return (
    <svg
      className="spark"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio={fluid ? "none" : undefined}
      style={style}
    >
      <path className="area" d={area} />
      <path className="line" d={line} vectorEffect="non-scaling-stroke" />
      {!fluid && <circle cx={lastX} cy={lastY} r="2" />}
    </svg>
  );
}
