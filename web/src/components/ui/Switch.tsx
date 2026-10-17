import type { ReactNode } from "react";

interface SwitchProps {
  checked: boolean;
  onChange: (value: boolean) => void;
  label?: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}

export function Switch({ checked, onChange, label, hint, disabled }: SwitchProps) {
  const control = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={`switch ${checked ? "on" : ""}`}
      disabled={disabled}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onChange(!checked);
      }}
    />
  );

  if (!label) {
    return control;
  }
  return (
    <div
      className="switch-row"
      onClick={() => {
        if (!disabled) {
          onChange(!checked);
        }
      }}
    >
      <div>
        <div>{label}</div>
        {hint && <div className="text-2">{hint}</div>}
      </div>
      {control}
    </div>
  );
}
