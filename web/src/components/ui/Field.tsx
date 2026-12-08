import type { ReactNode } from "react";

interface FieldProps {
  label: string;
  hint?: ReactNode;
  full?: boolean;
  children: ReactNode;
}

export function Field({ label, hint, full, children }: FieldProps) {
  return (
    <label className={`field ${full ? "full" : ""}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

// FieldBlock is a Field for composite controls (lists, chip groups): a
// <label> would forward clicks in its empty space to the first button.
export function FieldBlock({ label, hint, full, children }: FieldProps) {
  return (
    <div className={`field ${full ? "full" : ""}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </div>
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label?: string;
  icon?: ReactNode;
  count?: number;
  title?: string;
}

interface SegmentedProps<T extends string> {
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** stretch to the container width with equal-width segments */
  fill?: boolean;
}

export function Segmented<T extends string>({ options, value, onChange, fill }: SegmentedProps<T>) {
  return (
    <div className={fill ? "segmented fill" : "segmented"}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.title}
          className={o.value === value ? "active" : ""}
          onClick={() => onChange(o.value)}
        >
          {o.icon}
          {o.label}
          {o.count !== undefined && <span className="seg-count">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}
