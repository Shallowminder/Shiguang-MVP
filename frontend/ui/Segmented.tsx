"use client";
import { useRef } from "react";
import styles from "./Segmented.module.css";

export type Segment<T extends string> = { value: T; label: string; disabled?: boolean };

/** Radio group styled as a segmented switch. Arrow keys move and select. */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: Segment<T>[]; onChange: (v: T) => void; label: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function move(from: number, step: number) {
    const n = options.length;
    for (let i = 1; i <= n; i++) {
      const j = (from + step * i + n) % n;
      if (!options[j].disabled) {
        onChange(options[j].value);
        refs.current[j]?.focus();
        return;
      }
    }
  }
  return (
    <div role="radiogroup" aria-label={label} className={styles.seg}>
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowDown") {
              e.preventDefault();
              move(i, 1);
            } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
              e.preventDefault();
              move(i, -1);
            }
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
