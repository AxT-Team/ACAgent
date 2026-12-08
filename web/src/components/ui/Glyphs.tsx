import type { CSSProperties, ReactNode } from "react";
import { osLogoKey, osLogos } from "../../lib/osLogos";
import { t } from "../../i18n";

export function levelColor(value: number): string {
  if (value >= 90) {
    return "var(--red)";
  }
  if (value >= 75) {
    return "var(--amber)";
  }
  return "var(--text-2)";
}

interface RingProps {
  value: number;
  size?: number;
  stroke?: number;
  color?: string;
  track?: string;
  children?: ReactNode;
}

// Ring is a small circular progress indicator, value in 0..100.
export function Ring({ value, size = 14, stroke = 2, color, track = "var(--border-strong)", children }: RingProps) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value));
  return (
    <span className="gring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color ?? levelColor(v)}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${(v / 100) * c} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: "stroke-dasharray 0.5s var(--ease)" }}
        />
      </svg>
      {children && <span className="gring-label">{children}</span>}
    </span>
  );
}

// luminance of a #rrggbb colour, 0..1, used to keep very dark or very light
// brand colours readable on the opposite theme.
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
}

// OsIcon renders the brand mark of the host's distribution or OS in its
// brand colour, falling back to a neutral terminal glyph.
export function OsIcon({ os, platform, size = 15 }: { os: string; platform: string; size?: number }) {
  const key = osLogoKey(os, platform);
  const tip = platform || os || t("未知系统");
  if (!key) {
    return (
      <span className="os-icon" data-tip={tip}>
        <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden>
          <rect x="2" y="2.5" width="12" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <path
            d="M4.8 6.2 6.6 8l-1.8 1.8M8 10h3"
            stroke="currentColor"
            strokeWidth="1.3"
            fill="none"
            strokeLinecap="round"
          />
        </svg>
      </span>
    );
  }
  const logo = osLogos[key];
  const lum = luminance(logo.hex);
  const tone = lum < 0.3 ? "dim" : lum > 0.62 ? "bright" : "";
  return (
    <span className={`os-icon brand ${tone}`} data-tip={tip} style={{ "--os": logo.hex } as CSSProperties}>
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
        <path d={logo.path} fill="currentColor" />
      </svg>
    </span>
  );
}
// Donut is a larger ring used for headline ratios.
export function Donut({ value, size = 64, stroke = 6, color = "var(--green)", children }: RingProps) {
  return (
    <Ring value={value} size={size} stroke={stroke} color={color} track="var(--border)">
      {children}
    </Ring>
  );
}
