"use client";
import { useState } from "react";
import { Checkbox } from "../../ui/Checkbox";
import { DatePicker, TimeField } from "../../ui/DatePicker";
import { Icon } from "../../ui/Icon";
import { addDays, dateIn, localZone, md, mdTime, timeIn, zonedIso } from "../../lib/time";
import type { Context } from "../../lib/types";
import styles from "./panels.module.css";

export type When = { ctx: Context; date: string };

/**
 * When it happened ("发生在"), kept apart from when it was written ("记录于").
 * Wall-clock values are interpreted in the item's own time zone (or the browser's for new items).
 * `date` is a day without a time: old records, or the user unticking "记下具体时间".
 */
export function TimePanel({ value, date, onWhen, mode, recordedAt }: {
  value: Context;
  date: string;
  onWhen: (w: When) => void;
  mode: "compose" | "edit";
  recordedAt?: string;
}) {
  const now = new Date();
  const zone = value.timezone || localZone();
  const today = dateIn(now, zone);
  const occurred = value.occurred_at ? new Date(value.occurred_at) : null;
  const isNow = mode === "compose" && !occurred && !date;
  const selDate = occurred ? dateIn(occurred, zone) : date || today;
  const selTime = occurred ? timeIn(occurred, zone) : timeIn(now, zone);
  const withTime = !!occurred || isNow;
  const [calendar, setCalendar] = useState(false);

  function set(d: string, t: string | null) {
    if (t === null) return onWhen({ ctx: { ...value, occurred_at: null, timezone: null }, date: d });
    let iso = zonedIso(d, t, zone);
    if (Date.parse(iso) > Date.now()) iso = zonedIso(today, timeIn(now, zone), zone); // never in the future
    onWhen({ ctx: { ...value, occurred_at: iso, timezone: zone }, date: "" });
  }
  const pickDay = (d: string) => set(d, withTime ? selTime : null);
  const days = [
    { d: today, label: "今天" },
    { d: addDays(today, -1), label: "昨天" },
    { d: addDays(today, -2), label: "前天" },
  ];
  return (
    <>
      <h4 className={styles.title}>这件事发生在</h4>
      <div className={`${styles.words} num`}>
        {mode === "compose" && (
          <button type="button" className={styles.word} aria-pressed={isNow} onClick={() => onWhen({ ctx: { ...value, occurred_at: null, timezone: null }, date: "" })}>
            现在
          </button>
        )}
        {days.map((x) => (
          <button key={x.d} type="button" className={styles.word} aria-pressed={!isNow && selDate === x.d} onClick={() => pickDay(x.d)}>
            {x.label}
          </button>
        ))}
        <button type="button" className={styles.word} aria-expanded={calendar} aria-pressed={!isNow && !days.some((x) => x.d === selDate)} onClick={() => setCalendar((v) => !v)}>
          <Icon name="calendar" size={15} /> {days.some((x) => x.d === selDate) || isNow ? "更早…" : md(selDate)}
        </button>
      </div>
      {calendar && (
        <div className={styles.calendar}>
          <DatePicker value={selDate} today={today} max={today} label="发生日期" onChange={(d) => { pickDay(d); setCalendar(false); }} />
        </div>
      )}
      <div className={styles.foot}>
        <span className={styles.row}>
          {!isNow && (
            <>
              <Checkbox checked={withTime} onChange={(on) => set(selDate, on ? selTime : null)}>
                记下具体时间
              </Checkbox>
              {withTime && <TimeField value={selTime} label="发生时间" onChange={(t) => set(selDate, t)} />}
            </>
          )}
          {isNow && <span>保存时记下当时的时间</span>}
        </span>
        <span className="num">记录于 {recordedAt ? mdTime(recordedAt, localZone()) : "保存的那一刻"}</span>
      </div>
    </>
  );
}
