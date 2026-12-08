import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { Modal } from "../ui/Modal";
import { t } from "../../i18n";

interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  confirm?: string;
  danger?: boolean;
}

interface Pending extends ConfirmOptions {
  resolve: (ok: boolean) => void;
}

type AskConfirm = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<AskConfirm>(async () => false);

// ConfirmProvider replaces window.confirm with a styled dialog.
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null);

  const ask = useCallback<AskConfirm>((options) => {
    return new Promise<boolean>((resolve) => {
      setPending({ ...options, resolve });
    });
  }, []);

  const close = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };

  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      <Modal
        open={pending !== null}
        size="small"
        title={pending?.title}
        onClose={() => close(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => close(false)}>
              {t("取消")}
            </button>
            <button
              type="button"
              className={`btn ${pending?.danger ? "btn-danger" : "btn-primary"}`}
              onClick={() => close(true)}
              autoFocus
            >
              {pending?.confirm ?? t("确认")}
            </button>
          </>
        }
      >
        <div className="text-2">{pending?.message}</div>
      </Modal>
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  return useContext(ConfirmContext);
}
