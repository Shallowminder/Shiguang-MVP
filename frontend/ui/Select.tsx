"use client";
import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "./Icon";
import styles from "./Select.module.css";

export type Option<T extends string> = { value: T; label: string; disabled?: boolean };

/** Custom listbox. ↑↓ move, Enter/Space choose, Esc closes, Home/End jump, typing a letter is not needed for short lists. */
export function Select<T extends string>({ value, options, onChange, label, placeholder = "请选择", disabled }: {
  value: T | null;
  options: Option<T>[];
  onChange: (v: T) => void;
  label: string;
  placeholder?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const current = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const i = options.findIndex((o) => o.value === value);
    setActive(i >= 0 ? i : options.findIndex((o) => !o.disabled));
    list.current?.focus();
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!list.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("pointerdown", down);
    return () => document.removeEventListener("pointerdown", down);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  function step(from: number, dir: number) {
    for (let i = 1; i <= options.length; i++) {
      const j = (from + dir * i + options.length) % options.length;
      if (!options[j].disabled) return j;
    }
    return from;
  }
  function choose(i: number) {
    const o = options[i];
    if (!o || o.disabled) return;
    onChange(o.value);
    setOpen(false);
    button.current?.focus();
  }
  return (
    <div className={styles.sel}>
      <button
        ref={button}
        type="button"
        className={styles.btn}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label + (current ? "：" + current.label : "")}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className={current ? "" : styles.placeholder}>{current?.label ?? placeholder}</span>
        <Icon name="chevd" size={15} />
      </button>
      {open && (
        <ul
          ref={list}
          id={id}
          role="listbox"
          tabIndex={-1}
          aria-label={label}
          aria-activedescendant={`${id}-${active}`}
          className={styles.menu}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") setActive((a) => step(a, 1));
            else if (e.key === "ArrowUp") setActive((a) => step(a, -1));
            else if (e.key === "Home") setActive(step(-1, 1));
            else if (e.key === "End") setActive(step(options.length, -1));
            else if (e.key === "Enter" || e.key === " ") choose(active);
            else if (e.key === "Escape" || e.key === "Tab") {
              setOpen(false);
              if (e.key === "Escape") button.current?.focus();
              return;
            } else return;
            e.preventDefault();
          }}
        >
          {options.map((o, i) => (
            <li
              key={o.value}
              id={`${id}-${i}`}
              role="option"
              aria-selected={o.value === value}
              aria-disabled={o.disabled || undefined}
              data-active={i === active || undefined}
              onPointerEnter={() => !o.disabled && setActive(i)}
              onClick={() => choose(i)}
            >
              {o.label}
              {o.value === value && <Icon name="check" size={15} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
