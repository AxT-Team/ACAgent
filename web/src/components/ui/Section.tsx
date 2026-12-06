import type { ReactNode } from "react";

// Section is a heading with an optional count and action, over one card.
export function Section({
  title,
  count,
  aside,
  note,
  className = "",
  children,
}: {
  title: string;
  count?: number;
  aside?: ReactNode;
  note?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`st-sec ${className}`}>
      <div className="st-sec-head">
        <h2 className="st-sec-title">{title}</h2>
        {count !== undefined && <span className="lg-count">{count}</span>}
        {aside && <div className="st-sec-aside">{aside}</div>}
      </div>
      {note && <p className="st-sec-note">{note}</p>}
      <div className="st-card">{children}</div>
    </section>
  );
}
