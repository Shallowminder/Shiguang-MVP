"use client";
import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "./Icon";
import styles from "./TagInput.module.css";

/** Normalise a typed tag the way the backend does: drop leading #/＃, collapse spaces. */
export function cleanTag(raw: string): string {
  return raw.replace(/^[#＃]+/, "").replace(/\s+/g, " ").trim().slice(0, 40);
}

/**
 * Chips plus a combobox. Enter, comma or 、 adds; Backspace on an empty field removes the last chip.
 * With an empty field the list shows `recent`; while typing it shows `suggest(q)`.
 * IME composition (中文输入) is respected: Enter that confirms a candidate never adds a tag.
 */
export function TagInput({ value, onChange, suggest, recent = [], label, placeholder = "输入后回车添加", prefix = "#", max = 20 }: {
  value: string[];
  onChange: (v: string[]) => void;
  suggest?: (q: string) => Promise<string[]>;
  recent?: string[];
  label: string;
  placeholder?: string;
  prefix?: string;
  max?: number;
}) {
  const [text, setText] = useState("");
  const [found, setFound] = useState<string[]>([]);
  const [active, setActive] = useState(-1);
  const [focused, setFocused] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const has = (t: string) => value.some((v) => v.toLowerCase() === t.toLowerCase());

  useEffect(() => {
    const q = cleanTag(text);
    if (!q || !suggest) {
      setFound([]);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      suggest(q)
        .then((r) => live && setFound(r))
        .catch(() => live && setFound([]));
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [text, suggest]);

  const options = (cleanTag(text) ? found : recent).filter((t) => !has(t)).slice(0, 8);
  const listed = focused && options.length > 0;

  function add(raw: string) {
    const t = cleanTag(raw);
    if (!t || has(t) || value.length >= max) {
      setText("");
      return;
    }
    onChange([...value, t]);
    setText("");
    setActive(-1);
  }
  return (
    <div className={styles.wrap}>
      <div className={styles.field} onClick={() => input.current?.focus()}>
        {value.map((t) => (
          <span key={t} className={styles.chip}>
            {prefix}
            {t}
            <button type="button" aria-label={`移除 ${t}`} onClick={() => onChange(value.filter((v) => v !== t))}>
              <Icon name="close" size={12} />
            </button>
          </span>
        ))}
        <input
          ref={input}
          role="combobox"
          aria-label={label}
          aria-expanded={listed}
          aria-controls={id}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
          value={text}
          placeholder={value.length ? "" : placeholder}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 120)}
          onChange={(e) => {
            const v = e.target.value;
            if (/[,，、]$/.test(v)) add(v.slice(0, -1));
            else {
              setText(v);
              setActive(-1);
            }
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "ArrowDown" && options.length) {
              e.preventDefault();
              setActive((a) => (a + 1) % options.length);
            } else if (e.key === "ArrowUp" && options.length) {
              e.preventDefault();
              setActive((a) => (a <= 0 ? options.length - 1 : a - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              add(active >= 0 ? options[active] : text);
            } else if (e.key === "Backspace" && !text && value.length) {
              onChange(value.slice(0, -1));
            } else if (e.key === "Escape" && active >= 0) {
              e.stopPropagation();
              setActive(-1);
            }
          }}
        />
      </div>
      {listed && (
        <div className={styles.listWrap}>
          <span className={styles.caption}>{cleanTag(text) ? "已有的标签" : "最近使用"}</span>
          <ul id={id} role="listbox" aria-label={label + "建议"} className={styles.list}>
            {options.map((t, i) => (
              <li
                key={t}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => add(t)}
              >
                {prefix}
                {t}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
