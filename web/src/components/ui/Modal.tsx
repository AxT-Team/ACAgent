import { X } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { useScrollLock } from "../../hooks/useMediaQuery";
import { Kbd } from "./Kbd";
import { t } from "../../i18n";

interface ModalProps {
  open: boolean;
  title: ReactNode;
  crumb?: ReactNode;
  onClose: () => void;
  onSubmit?: () => void;
  footer?: ReactNode;
  size?: "small" | "wide";
  children: ReactNode;
}

export function Modal({ open, title, crumb, onClose, onSubmit, footer, size, children }: ModalProps) {
  useScrollLock(open);
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && onSubmit) {
        e.preventDefault();
        onSubmit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, onSubmit]);

  if (!open) {
    return null;
  }
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className={`modal ${size ?? ""}`} role="dialog" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          {crumb && <span className="modal-crumb">{crumb}</span>}
          {crumb && <span className="muted">/</span>}
          <span className="modal-title">{title}</span>
          <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={onClose} aria-label={t("关闭")}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && (
          <div className="modal-foot">
            {onSubmit && (
              <span className="hint row" style={{ gap: 4 }}>
                <Kbd>Ctrl</Kbd>
                <Kbd>↵</Kbd>
                {t("提交")}
              </span>
            )}
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
