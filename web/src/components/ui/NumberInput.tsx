import { useState } from "react";

interface NumberInputProps {
  value: number | null | undefined;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  /** allow decimals; integers only by default */
  decimal?: boolean;
  /** empty input reports null instead of keeping the last value */
  nullable?: boolean;
  placeholder?: string;
}

const show = (v: number | null | undefined) => (v === null || v === undefined || Number.isNaN(v) ? "" : String(v));

// NumberInput keeps what is typed as text, so "05" cannot appear and a
// half-typed value is not forced into range; it reports the value clamped to
// [min, max] and shows that value once it loses focus.
export function NumberInput({ value, onChange, min, max, decimal, nullable, placeholder }: NumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (n: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));

  const edit = (raw: string) => {
    let text = raw.replace(decimal ? /[^\d.-]/g : /[^\d-]/g, "");
    const negative = text.startsWith("-") && (min === undefined || min < 0);
    text = text.replace(/-/g, "");
    if (decimal) {
      const [whole, ...rest] = text.split(".");
      text = rest.length ? `${whole}.${rest.join("")}` : whole;
    }
    text = text.replace(/^0+(?=\d)/, "");
    if (negative) text = "-" + text;
    setDraft(text);
    const n = Number(text);
    if (text === "" || text === "-" || text === "." || Number.isNaN(n)) {
      if (nullable && text === "") onChange(null);
      return;
    }
    onChange(clamp(decimal ? n : Math.trunc(n)));
  };

  return (
    <input
      className="input"
      type="text"
      inputMode={decimal ? "decimal" : "numeric"}
      autoComplete="off"
      placeholder={placeholder}
      value={draft ?? show(value)}
      onChange={(e) => edit(e.target.value)}
      onFocus={() => setDraft(show(value))}
      onBlur={() => setDraft(null)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        const base = value ?? min ?? 0;
        const next = clamp(base + (e.key === "ArrowUp" ? 1 : -1));
        setDraft(String(next));
        onChange(next);
      }}
    />
  );
}
