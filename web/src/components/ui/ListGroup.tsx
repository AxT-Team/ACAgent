import { ChevronDown } from "lucide-react";
import { useState, type ReactNode } from "react";

interface ListGroupProps {
  title: ReactNode;
  count?: number;
  icon?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}

export function ListGroup({ title, count, icon, defaultOpen = true, children }: ListGroupProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="list-group">
      <div className={`lg-head ${open ? "" : "collapsed"}`} onClick={() => setOpen(!open)}>
        <ChevronDown size={14} className="chev" />
        {icon}
        <span>{title}</span>
        {count !== undefined && <span className="lg-count">{count}</span>}
      </div>
      {open && <div className="lg-body">{children}</div>}
    </div>
  );
}
