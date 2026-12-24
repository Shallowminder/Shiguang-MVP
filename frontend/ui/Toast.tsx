"use client";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icon";
import styles from "./Toast.module.css";

export type ToastInput = {
  text: string;
  tone?: "ok" | "error" | "info";
  /** One inline action such as 重试 or 撤销. */
  action?: { label: string; onClick: () => void };
  /** Milliseconds; errors with an action stay until dismissed by default. */
  duration?: number;
};
type Item = ToastInput & { id: number };

const ToastContext = createContext<(t: ToastInput) => void>(() => {});

/** Show a bottom-centred result line. Text says the outcome, never a technical state. */
export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const seq = useRef(0);
  const dismiss = useCallback((id: number) => setItems((all) => all.filter((t) => t.id !== id)), []);
  const show = useCallback(
    (t: ToastInput) => {
      const id = ++seq.current;
      setItems((all) => [...all.slice(-2), { ...t, id }]);
      const ms = t.duration ?? (t.tone === "error" && t.action ? 0 : 5000);
      if (ms) setTimeout(() => dismiss(id), ms);
    },
    [dismiss],
  );
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className={styles.stack} role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`${styles.toast} ${styles[t.tone || "ok"]}`}>
            <Icon name={t.tone === "error" || t.tone === "info" ? "info" : "check"} size={16} className={styles.mark} />
            <span>{t.text}</span>
            {t.action && (
              <button
                type="button"
                className={styles.action}
                onClick={() => {
                  dismiss(t.id);
                  t.action!.onClick();
                }}
              >
                {t.action.label}
              </button>
            )}
            <button type="button" className={styles.close} aria-label="关闭提示" onClick={() => dismiss(t.id)}>
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
