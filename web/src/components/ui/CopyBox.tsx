import { Check, Copy } from "lucide-react";
import { useState } from "react";

export function CopyBox({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="codebox mono">
      <button className="btn btn-sm" style={{ position: "absolute", top: 8, right: 8 }} onClick={copy}>
        {copied ? <Check size={14} /> : <Copy size={14} />}
        {copied ? "已复制" : "复制"}
      </button>
      <div style={{ paddingRight: 80 }}>{text}</div>
    </div>
  );
}
