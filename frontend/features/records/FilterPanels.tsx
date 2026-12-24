"use client";
import { useState } from "react";
import { Button, DatePicker, Icon, Segmented, TagInput } from "../../ui";
import { WEATHER_KEYS, type Suggestions, type Weather } from "../../lib/types";
import { WEATHER_LABEL } from "../context/labels";
import { md } from "../../lib/time";
import styles from "../context/panels.module.css";

/** Facet panels for the record filter bar. Each edits one part of the filters. */
export function TagFilter({ value, onChange, s, suggest }: { value: string[]; onChange: (v: string[]) => void; s: Suggestions; suggest: (q: string) => Promise<string[]> }) {
  return <TagInput label="按标签筛选" value={value} onChange={onChange} recent={s.tags.map((t) => t.name)} suggest={suggest} placeholder="标签名，回车添加" />;
}

export function WordFilter({ words, value, onChange, empty }: { words: string[]; value: string[]; onChange: (v: string[]) => void; empty: string }) {
  if (!words.length) return <p className="hint" style={{ margin: 0 }}>{empty}</p>;
  return (
    <div className={styles.words}>
      {words.map((w) => {
        const on = value.includes(w);
        return (
          <button key={w} type="button" className={styles.word} aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== w) : [...value, w])}>
            {w}
          </button>
        );
      })}
    </div>
  );
}

export function WeatherFilter({ value, onChange }: { value: Weather | null; onChange: (w: Weather | null) => void }) {
  return (
    <div className={styles.wx}>
      {WEATHER_KEYS.map((k) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(value === k ? null : k)}>
          <Icon name={k} size={22} />
          {WEATHER_LABEL[k]}
        </button>
      ))}
    </div>
  );
}

export function PlaceFilter({ value, onChange, places }: { value: string; onChange: (p: string) => void; places: string[] }) {
  const [text, setText] = useState("");
  return (
    <>
      {places.length > 0 && (
        <div className={styles.words}>
          {places.map((p) => (
            <button key={p} type="button" className={styles.word} aria-pressed={value.toLowerCase() === p.toLowerCase()} onClick={() => onChange(value === p ? "" : p)}>
              {p}
            </button>
          ))}
        </div>
      )}
      <div className={styles.foot}>
        <input
          className={styles.lineInput}
          placeholder="地点全名，回车筛选"
          aria-label="地点名称"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && text.trim()) {
              onChange(text.trim());
              setText("");
            }
          }}
        />
      </div>
    </>
  );
}

export function DateFilter({ start, end, today, onChange }: { start: string; end: string; today: string; onChange: (start: string, end: string) => void }) {
  const [edge, setEdge] = useState<"start" | "end">(start && !end ? "end" : "start");
  const value = (edge === "start" ? start : end) || today;
  return (
    <>
      <Segmented
        label="选择起止"
        value={edge}
        onChange={setEdge}
        options={[
          { value: "start", label: start ? `从 ${md(start)}` : "从哪天" },
          { value: "end", label: end ? `到 ${md(end)}` : "到哪天" },
        ]}
      />
      <div style={{ marginTop: 12 }}>
        <DatePicker
          value={value}
          today={today}
          max={today}
          label={edge === "start" ? "开始日期" : "结束日期"}
          onChange={(d) => {
            if (edge === "start") {
              onChange(d, end && end < d ? "" : end);
              setEdge("end");
            } else onChange(start && start > d ? "" : start, d);
          }}
        />
      </div>
      {(start || end) && (
        <div className={styles.foot}>
          <Button size="s" variant="quiet" onClick={() => onChange("", "")}>
            清除日期
          </Button>
        </div>
      )}
    </>
  );
}
