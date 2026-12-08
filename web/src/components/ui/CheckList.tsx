import { Check } from "lucide-react";
import { useState, type ReactNode } from "react";
import { t } from "../../i18n";

export interface CheckItem<T> {
  id: T;
  label: string;
  icon?: ReactNode;
  meta?: ReactNode;
}

interface CheckListProps<T> {
  items: CheckItem<T>[];
  value: T[];
  onChange: (value: T[]) => void;
  min?: number;
  empty?: string;
}

// CheckList is a compact two-column multi-select. Long lists get a filter
// box and select-all; selection order follows the item order.
export function CheckList<T extends string | number>({ items, value, onChange, min = 0, empty }: CheckListProps<T>) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shown = needle ? items.filter((i) => i.label.toLowerCase().includes(needle)) : items;
  const allOn = shown.length > 0 && shown.every((i) => value.includes(i.id));

  const toggle = (id: T) => {
    const next = value.includes(id) ? value.filter((x) => x !== id) : [...value, id];
    if (next.length >= min) {
      onChange(items.map((i) => i.id).filter((x) => next.includes(x)));
    }
  };
  const toggleAll = () => {
    const ids = shown.map((i) => i.id);
    const next = allOn ? value.filter((x) => !ids.includes(x)) : [...new Set([...value, ...ids])];
    if (next.length >= min) {
      onChange(items.map((i) => i.id).filter((x) => next.includes(x)));
    }
  };

  if (items.length === 0) {
    return <div className="cz-list-empty">{empty ?? t("暂无可选项")}</div>;
  }
  return (
    <div className="cz-listwrap">
      {items.length > 6 && (
        <div className="cz-list-tools">
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("筛选…")} />
          <button type="button" className="btn btn-ghost btn-sm" onClick={toggleAll}>
            {allOn ? t("取消全选") : t("全选")}
          </button>
        </div>
      )}
      <div className="cz-list">
        {shown.map((i) => {
          const on = value.includes(i.id);
          return (
            <button
              key={i.id}
              type="button"
              className={`cz-check ${on ? "on" : ""}`}
              disabled={on && value.length <= min}
              onClick={() => toggle(i.id)}
            >
              <span className="cz-box">{on && <Check size={11} strokeWidth={3} />}</span>
              {i.icon}
              <span className="ellipsis">{i.label}</span>
              {i.meta && <span className="cz-meta">{i.meta}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
