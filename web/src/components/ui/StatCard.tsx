import type { ReactNode } from "react";

interface StatCardProps {
  label?: string;
  className?: string;
  icon?: ReactNode;
  value: ReactNode;
  unit?: string;
  visual?: ReactNode;
  foot?: ReactNode;
  valueColor?: string;
}

export function StatCard({ label, className, icon, value, unit, visual, foot, valueColor }: StatCardProps) {
  return (
    <div className={className ? `stat ${className}` : "stat"}>
      {label && (
        <div className="stat-label">
          {icon}
          {label}
        </div>
      )}
      <div className="stat-value" style={valueColor ? { color: valueColor } : undefined}>
        {value}
        {unit && <span className="stat-unit">{unit}</span>}
      </div>
      {visual && <div className="stat-visual">{visual}</div>}
      {foot && <div className="stat-foot">{foot}</div>}
    </div>
  );
}
