"use client";
import { useEffect, useRef, useState } from "react";
import { addDays } from "../lib/time";
import { Icon } from "./Icon";
import styles from "./DatePicker.module.css";

const pad = (n: number) => String(n).padStart(2, "0");
const ym = (d: string) => d.slice(0, 7);
function shiftMonth(month: string, n: number) {
  const [y, m] = month.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}`;
}
function monthDays(month: string) {
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); // 0 = Sunday
  const lead = (first + 6) % 7; // weeks start on Monday
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { lead, days: Array.from({ length: count }, (_, i) => `${month}-${pad(i + 1)}`) };
}

/**
 * Self-drawn month calendar. Arrow keys move by day/week, PageUp/PageDown by month,
 * Home/End to week start/end, Enter or Space selects. Dates after `max` are disabled.
 */
export function DatePicker({ value, onChange, max, today, label = "选择日期" }: { value: string; onChange: (d: string) => void; max?: string; today: string; label?: string }) {
  const [month, setMonth] = useState(ym(value));
  const [focus, setFocus] = useState(value);
  const grid = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useEffect(() => setMonth(ym(value)), [value]);
  useEffect(() => {
    if (!moved.current) return;
    grid.current?.querySelector<HTMLButtonElement>(`[data-day="${focus}"]`)?.focus();
  }, [focus, month]);
  const { lead, days } = monthDays(month);
  const allowed = (d: string) => !max || d <= max;
  function go(d: string) {
    moved.current = true;
    setFocus(d);
    if (ym(d) !== month) setMonth(ym(d));
  }
  const [y, m] = month.split("-").map(Number);
  return (
    <div className={styles.dp} role="group" aria-label={label}>
      <div className={styles.head}>
        <button type="button" aria-label="上个月" onClick={() => setMonth(shiftMonth(month, -1))}>
          <Icon name="chevl" size={16} />
        </button>
        <span className="num" aria-live="polite">
          {y}年{m}月
        </span>
        <button type="button" aria-label="下个月" disabled={!!max && shiftMonth(month, 1) > ym(max)} onClick={() => setMonth(shiftMonth(month, 1))}>
          <Icon name="chev" size={16} />
        </button>
      </div>
      <div className={styles.grid} ref={grid} role="grid">
        {"一二三四五六日".split("").map((w) => (
          <span key={w} className={styles.week} aria-hidden="true">
            {w}
          </span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={"x" + i} />
        ))}
        {days.map((d) => {
          const tab = ym(focus) === month ? d === focus : d === days[0];
          return (
            <button
              key={d}
              type="button"
              data-day={d}
              className={`${styles.day} ${d === today ? styles.today : ""}`}
              aria-selected={d === value}
              aria-label={`${+d.slice(5, 7)}月${+d.slice(8)}日${d === today ? "，今天" : ""}`}
              tabIndex={tab ? 0 : -1}
              disabled={!allowed(d)}
              onClick={() => onChange(d)}
              onKeyDown={(e) => {
                const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
                const dow = (new Date(d + "T00:00:00Z").getUTCDay() + 6) % 7;
                let next: string | null = null;
                if (e.key in step) next = addDays(d, step[e.key]);
                else if (e.key === "PageUp") next = shiftMonth(ym(d), -1) + d.slice(7);
                else if (e.key === "PageDown") next = shiftMonth(ym(d), 1) + d.slice(7);
                else if (e.key === "Home") next = addDays(d, -dow);
                else if (e.key === "End") next = addDays(d, 6 - dow);
                if (!next) return;
                e.preventDefault();
                if (max && next > max) next = max;
                go(next);
              }}
            >
              {+d.slice(8)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Hour and minute fields; ↑↓ step, typing digits works, values are clamped. */
export function TimeField({ value, onChange, label = "时间" }: { value: string; onChange: (t: string) => void; label?: string }) {
  const [h, m] = value.split(":").map(Number);
  const part = (v: number, limit: number, set: (n: number) => void, name: string) => (
    <input
      className={`${styles.time} num`}
      inputMode="numeric"
      aria-label={`${label}：${name}`}
      value={pad(v)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const n = parseInt(e.target.value.replace(/\D/g, "").slice(-2) || "0", 10);
        set(Math.min(limit - 1, Math.max(0, n)));
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          set((v + (e.key === "ArrowUp" ? 1 : -1) + limit) % limit);
        }
      }}
    />
  );
  return (
    <span className={styles.timeRow} role="group" aria-label={label}>
      {part(h, 24, (n) => onChange(`${pad(n)}:${pad(m)}`), "小时")}
      <span aria-hidden="true">:</span>
      {part(m, 60, (n) => onChange(`${pad(h)}:${pad(n)}`), "分钟")}
    </span>
  );
}
