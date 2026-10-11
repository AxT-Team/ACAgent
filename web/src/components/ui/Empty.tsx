import type { ReactNode } from "react";

interface EmptyProps {
  icon: ReactNode;
  title: string;
  hint?: string;
  action?: ReactNode;
}

export function Empty({ icon, title, hint, action }: EmptyProps) {
  return (
    <div className="empty">
      <div className="icon-box tone-gray">{icon}</div>
      <div className="empty-title">{title}</div>
      {hint && <div className="small">{hint}</div>}
      {action && <div className="mt">{action}</div>}
    </div>
  );
}
