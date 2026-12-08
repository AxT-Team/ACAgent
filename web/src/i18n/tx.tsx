import { Fragment, type ReactNode } from "react";
import { t } from ".";

// tx translates a text whose {0}, {1}… placeholders are elements, e.g.
// tx("共 {0} 台主机", <b>{n}</b>).
export function tx(key: string, ...nodes: ReactNode[]): ReactNode {
  return t(key)
    .split(/(\{\d+\})/)
    .map((part, i) => {
      const m = /^\{(\d+)\}$/.exec(part);
      return <Fragment key={i}>{m ? nodes[+m[1]] : part}</Fragment>;
    });
}
