"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "../../ui/Icon";
import { dateIn, localZone, md, mdTime } from "../../lib/time";
import type { Context } from "../../lib/types";
import { EmotionPanel } from "./EmotionPanel";
import { PlacePanel } from "./PlacePanel";
import { TagPanel } from "./TagPanel";
import { TimePanel, type When } from "./TimePanel";
import { WeatherPanel } from "./WeatherPanel";
import { WEATHER_LABEL, temp } from "./labels";
import { useSuggestions } from "./useSuggestions";
import styles from "./ContextSentence.module.css";
import panel from "./panels.module.css";

type Slot = "place" | "weather" | "emotion" | "tags" | "time";

/**
 * The context as one clickable sentence: “此刻在＿，＿，感到＿，关于＿。＿”.
 * Each blank unfolds its panel in place, one at a time, never as a modal. Esc folds it back.
 * Shared by the composer, record editing and ideas (mode="idea" has no time slot).
 */
export function ContextSentence({ value, onChange, mode, date = "", onWhen, recordedAt }: {
  value: Context;
  onChange: (c: Context) => void;
  mode: "compose" | "edit" | "idea";
  /** Day without time (see TimePanel). */
  date?: string;
  onWhen?: (w: When) => void;
  /** created_at of an existing item, for "记录于". */
  recordedAt?: string;
}) {
  const [open, setOpen] = useState<Slot | null>(null);
  const [used, setUsed] = useState(false);
  const s = useSuggestions(used);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) setUsed(true);
  }, [open]);

  const zone = value.timezone || localZone();
  const slot = (k: Slot, filled: boolean, label: ReactNode, name: string, icon?: ReactNode) => (
    <button
      type="button"
      className={`${styles.slot} ${filled ? "" : styles.empty}`}
      data-slot={k}
      aria-expanded={open === k}
      aria-controls={id + k}
      aria-label={`${name}：${typeof label === "string" ? label : ""}`.replace(/：$/, "")}
      onClick={() => setOpen(open === k ? null : k)}
    >
      {icon}
      {label}
    </button>
  );
  const w = value.weather;
  const weatherLabel = w || value.temperature !== null ? `${w ? WEATHER_LABEL[w] : ""}${value.temperature !== null ? (w ? " " : "") + temp(value.temperature) : ""}` : "天气如何";
  const timeLabel = value.occurred_at ? `发生在 ${mdTime(value.occurred_at, zone)}` : date ? `发生在 ${md(date)}` : mode === "compose" ? "时间是现在" : "补上发生时间";
  const timeFilled = !!value.occurred_at || !!date;

  return (
    <div
      ref={root}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        e.stopPropagation();
        const k = open;
        setOpen(null);
        root.current?.querySelector<HTMLElement>(`[data-slot="${k}"]`)?.focus();
      }}
    >
      <p className={styles.sentence}>
        {mode === "compose" ? "此刻在 " : "在 "}
        {slot("place", !!value.place_name, value.place_name || "某个地方", "地点")}，
        {slot("weather", !!(w || value.temperature !== null), weatherLabel, "天气", w ? <Icon name={w} size={15} className={styles.ic} /> : undefined)}，感到{" "}
        {slot("emotion", value.emotions.length > 0, value.emotions.length ? value.emotions.map((e) => e.name).join("、") : "……", "情绪")}，关于{" "}
        {slot("tags", value.tags.length > 0, value.tags.length ? value.tags.map((t) => "#" + t).join(" ") : "什么", "标签")}。
        {mode !== "idea" && <> {slot("time", timeFilled, timeLabel, "时间")}</>}
      </p>
      {open && (
        <div id={id + open} className={panel.panel} role="group" aria-label={{ place: "地点", weather: "天气", emotion: "情绪", tags: "标签", time: "发生时间" }[open]}>
          {open === "place" && <PlacePanel value={value} onChange={onChange} places={s.places} />}
          {open === "weather" && <WeatherPanel value={value} onChange={onChange} />}
          {open === "emotion" && <EmotionPanel value={value} onChange={onChange} words={s.emotions.map((e) => e.name)} />}
          {open === "tags" && <TagPanel value={value} onChange={onChange} recent={s.tags.map((t) => t.name)} suggest={s.suggestTags} />}
          {open === "time" && mode !== "idea" && (
            <TimePanel value={value} date={date} mode={mode} recordedAt={recordedAt} onWhen={(x) => (onWhen ? onWhen(x) : onChange(x.ctx))} />
          )}
        </div>
      )}
    </div>
  );
}

/** record_date implied by a context + optional day (for PUT /records). */
export function recordDateOf(value: Context, date: string, fallback: string) {
  if (value.occurred_at) return dateIn(new Date(value.occurred_at), value.timezone || localZone());
  return date || fallback;
}
