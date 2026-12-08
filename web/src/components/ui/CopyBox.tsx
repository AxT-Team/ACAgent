import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { t } from "../../i18n";

interface CopyBoxProps {
  text: string;
  /** shell prompt shown before the text, e.g. "$" */
  prompt?: string;
}

export function CopyBox({ text, prompt }: CopyBoxProps) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="codebox">
      <button type="button" className="btn btn-sm" onClick={copy}>
        {copied ? <Check size={13} /> : <Copy size={13} />}
        {copied ? t("已复制") : t("复制")}
      </button>
      {prompt && <span className="prompt">{prompt} </span>}
      {text}
    </div>
  );
}
