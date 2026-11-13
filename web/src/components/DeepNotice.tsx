import { LockKeyhole } from "lucide-react";
import type { ReactNode } from "react";
import { CopyBox } from "./ui/CopyBox";

// DeepNotice explains that a deep monitoring item has to be enabled in the
// agent's own config file, and shows the snippet to add.
export function DeepNotice({ children, snippet }: { children: ReactNode; snippet: string }) {
  return (
    <div className="deep-notice">
      <div className="notice">
        <LockKeyhole size={14} />
        <span>{children}</span>
      </div>
      <CopyBox text={snippet} />
    </div>
  );
}
