"use client";
import type { ReactNode } from "react";
import { Icon } from "./Icon";
import styles from "./Checkbox.module.css";

/** Custom checkbox (role="checkbox"); Space and Enter toggle it. */
export function Checkbox({ checked, onChange, disabled, children }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} disabled={disabled} className={styles.cb} onClick={() => onChange(!checked)}>
      <span className={styles.box}>{checked && <Icon name="check" size={14} />}</span>
      <span>{children}</span>
    </button>
  );
}
