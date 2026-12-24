"use client";
import { useEffect, useState } from "react";
import { api } from "../../app/api";
import { Button, Icon } from "../../ui";
import type { Page, JournalRecord } from "../../lib/types";
import { addDays } from "../../lib/time";
import { archiveBody, type Filters } from "./query";
import styles from "./Records.module.css";

const pad = (n: number) => String(n).padStart(2, "0");
export function shiftMonth(month: string, n: number) {
  const [y, m] = month.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}`;
}

/** Month grid with how many records each day has (POST /archive calendar=true). Picking a day filters the list. */
export function MonthCalendar({ month, filters, today, onMonth, onDay }: { month: string; filters: Filters; today: string; onMonth: (m: string) => void; onDay: (d: string) => void }) {
  const [days, setDays] = useState<Record<string, number> | null>(null);
  const [error, setError] = useState("");
  const [y, m] = month.split("-").map(Number);
  const start = `${month}-01`;
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const end = `${month}-${pad(count)}`;
  const body = JSON.stringify({ ...archiveBody({ ...filters, day: "", start, end }), calendar: true });

  useEffect(() => {
    const ctl = new AbortController();
    setDays(null);
    setError("");
    api<Page<JournalRecord>>("/archive", JSON.parse(body), "POST", ctl.signal)
      .then((p) => setDays(p.days || {}))
      .catch((e) => !ctl.signal.aborted && setError(e.message));
    return () => ctl.abort();
  }, [body]);

  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const total = days ? Object.values(days).reduce((a, b) => a + b, 0) : 0;
  return (
    <div className={styles.calendar}>
      <div className={styles.calHead}>
        <button type="button" aria-label="上个月" onClick={() => onMonth(shiftMonth(month, -1))}>
          <Icon name="chevl" size={17} />
        </button>
        <span className="num" aria-live="polite">
          {y}年{m}月{days && <span className="hint">　{total} 段</span>}
        </span>
        <button type="button" aria-label="下个月" disabled={month >= today.slice(0, 7)} onClick={() => onMonth(shiftMonth(month, 1))}>
          <Icon name="chev" size={17} />
        </button>
      </div>
      {error ? (
        <p className="hint" role="alert">
          {error} <Button size="s" variant="quiet" onClick={() => onMonth(month)}>重试</Button>
        </p>
      ) : (
        <div className={styles.calGrid} role="grid" aria-busy={!days}>
          {"一二三四五六日".split("").map((w) => (
            <span key={w} className={styles.calWeek} aria-hidden="true">
              {w}
            </span>
          ))}
          {Array.from({ length: lead }, (_, i) => (
            <span key={"x" + i} />
          ))}
          {Array.from({ length: count }, (_, i) => {
            const d = addDays(start, i);
            const n = days?.[d] || 0;
            return (
              <button
                key={d}
                type="button"
                className={`${styles.calDay} ${d === today ? styles.calToday : ""}`}
                data-has={n ? "1" : undefined}
                disabled={!n}
                aria-label={`${m}月${i + 1}日，${n ? n + " 段记录" : "没有记录"}`}
                onClick={() => onDay(d)}
              >
                <span className="num">{i + 1}</span>
                {n > 0 && <span className={styles.calDots}>{n > 1 ? <span className="num">{n}</span> : "·"}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
