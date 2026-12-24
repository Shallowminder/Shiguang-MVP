"use client";
import { useState } from "react";
import type { Context, Emotion } from "../../lib/types";
import styles from "./panels.module.css";

const MAX = 12;

/** Several feelings at once, custom words, and an optional 1–5 intensity for the one in focus. */
export function EmotionPanel({ value, onChange, words }: { value: Context; onChange: (c: Context) => void; words: string[] }) {
  const [focus, setFocus] = useState<string | null>(value.emotions.at(-1)?.name ?? null);
  const [text, setText] = useState("");
  const chosen = (n: string) => value.emotions.find((e) => e.name.toLowerCase() === n.toLowerCase());
  const all = [...words, ...value.emotions.map((e) => e.name).filter((n) => !words.some((w) => w.toLowerCase() === n.toLowerCase()))];
  const set = (emotions: Emotion[]) => onChange({ ...value, emotions });

  function toggle(name: string) {
    if (chosen(name)) {
      set(value.emotions.filter((e) => e.name.toLowerCase() !== name.toLowerCase()));
      if (focus === name) setFocus(null);
    } else if (value.emotions.length < MAX) {
      set([...value.emotions, { name, intensity: null }]);
      setFocus(name);
    }
  }
  function add() {
    const n = text.replace(/\s+/g, " ").trim().slice(0, 20);
    setText("");
    if (!n) return;
    if (!chosen(n)) toggle(n);
    else setFocus(chosen(n)!.name);
  }
  const current = focus ? chosen(focus) : undefined;
  return (
    <>
      <h4 className={styles.title}>此刻的感受，可以不止一种</h4>
      <div className={styles.words}>
        {all.map((n) => {
          const e = chosen(n);
          return (
            <button key={n} type="button" className={styles.word} aria-pressed={!!e} onClick={() => toggle(n)} disabled={!e && value.emotions.length >= MAX}>
              {n}
              {e?.intensity ? <sup>{e.intensity}</sup> : null}
            </button>
          );
        })}
      </div>
      <div className={styles.foot}>
        <input
          className={styles.lineInput}
          value={text}
          placeholder="用自己的词，回车添加"
          aria-label="自定义情绪"
          maxLength={20}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              add();
            }
          }}
        />
        {current && (
          <span role="group" aria-label={`“${current.name}”的强度`}>
            “{current.name}”的强度
            <span className={styles.scale}>
              {[1, 2, 3, 4, 5].map((i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={`强度 ${i}`}
                  aria-pressed={current.intensity === i}
                  className={i <= (current.intensity || 0) ? styles.on : undefined}
                  onClick={() => set(value.emotions.map((e) => (e === current ? { ...e, intensity: e.intensity === i ? null : i } : e)))}
                >
                  <span />
                </button>
              ))}
            </span>
          </span>
        )}
      </div>
    </>
  );
}
