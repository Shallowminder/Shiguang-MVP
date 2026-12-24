"use client";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import styles from "./Popover.module.css";

/**
 * Floating panel anchored to a trigger. Place both inside <PopoverAnchor>.
 * Esc or a click outside closes it and returns focus to the trigger.
 * On narrow screens it becomes a sheet above the bottom navigation.
 */
export function Popover({ open, onClose, anchor, label, children, align = "start", width }: {
  open: boolean;
  onClose: () => void;
  anchor: RefObject<HTMLElement | null>;
  label: string;
  children: ReactNode;
  align?: "start" | "end";
  width?: number;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const el = panel.current;
    const first = el?.querySelector<HTMLElement>("[data-autofocus], input, button:not([disabled]), [tabindex='0']");
    first?.focus();
    function down(e: PointerEvent) {
      const t = e.target as Node;
      if (el?.contains(t) || anchor.current?.contains(t)) return;
      onClose();
    }
    function key(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
      anchor.current?.focus();
    }
    document.addEventListener("pointerdown", down);
    el?.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      el?.removeEventListener("keydown", key);
    };
  }, [open, onClose, anchor]);
  if (!open) return null;
  return (
    <div ref={panel} role="dialog" aria-label={label} className={`${styles.pop} ${align === "end" ? styles.end : ""}`} style={width ? { width } : undefined}>
      {children}
    </div>
  );
}

export function PopoverAnchor({ children }: { children: ReactNode }) {
  return <span className={styles.anchor}>{children}</span>;
}

/** Open state, toggle and trigger ref for one popover. */
export function usePopover<T extends HTMLElement = HTMLButtonElement>() {
  const [open, setOpen] = useState(false);
  const anchor = useRef<T>(null);
  return { open, setOpen, anchor, toggle: () => setOpen((v) => !v), close: () => setOpen(false) };
}
