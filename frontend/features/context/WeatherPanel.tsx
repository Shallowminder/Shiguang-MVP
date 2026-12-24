"use client";
import { useState } from "react";
import { Icon } from "../../ui/Icon";
import { WEATHER_KEYS, type Context } from "../../lib/types";
import { WEATHER_LABEL, parseTemp } from "./labels";
import styles from "./panels.module.css";

/** Weather chosen by hand, plus an optional temperature. No weather service is called. */
export function WeatherPanel({ value, onChange }: { value: Context; onChange: (c: Context) => void }) {
  const [raw, setRaw] = useState(value.temperature === null ? "" : String(value.temperature));
  const t = parseTemp(raw);
  const bad = Number.isNaN(t);
  return (
    <>
      <h4 className={styles.title}>天气，由你来选</h4>
      <div className={styles.wx}>
        {WEATHER_KEYS.map((k) => (
          <button key={k} type="button" aria-pressed={value.weather === k} onClick={() => onChange({ ...value, weather: value.weather === k ? null : k })}>
            <Icon name={k} size={22} />
            {WEATHER_LABEL[k]}
          </button>
        ))}
      </div>
      <div className={styles.foot}>
        <span className={styles.row}>
          <input
            className={`${styles.lineInput} num`}
            style={{ width: "9em" }}
            inputMode="decimal"
            placeholder="温度（可不填）"
            aria-label="温度，摄氏度"
            aria-invalid={bad || undefined}
            value={raw}
            onChange={(e) => {
              setRaw(e.target.value);
              const n = parseTemp(e.target.value);
              if (!Number.isNaN(n)) onChange({ ...value, temperature: n });
            }}
          />
          <span className={bad ? styles.error : undefined}>{bad ? "请输入 −90 到 70 之间的数字" : "°C"}</span>
        </span>
        <span>不会自动获取天气</span>
      </div>
    </>
  );
}
