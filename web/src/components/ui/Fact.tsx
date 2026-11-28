import type { ReactNode } from "react";

interface FactProps {
  icon: ReactNode;
  label: string;
  title?: string;
  mono?: boolean;
  children: ReactNode;
}

// Fact is one labelled value of a detail page summary; place it in a
// <dl className="facts"> inside a .detail-summary panel.
export function Fact({ icon, label, title, mono, children }: FactProps) {
  return (
    <div className="fact">
      <span className="fact-icon">{icon}</span>
      <div className="fact-text">
        <dt>{label}</dt>
        <dd className={mono ? "mono" : ""} title={title}>
          {children}
        </dd>
      </div>
    </div>
  );
}
