import { Icon } from "../../ui/Icon";
import type { Context } from "../../lib/types";
import { WEATHER_LABEL, temp } from "./labels";
import styles from "./ContextLine.module.css";

/** Read-only one-line context: 在 公司，阴 8°，遗憾、迷茫　#工作 #行动 */
export function ContextLine({ value, className }: { value: Context; className?: string }) {
  const parts: React.ReactNode[] = [];
  if (value.place_name)
    parts.push(
      <span key="p">
        在 <b>{value.place_name}</b>
      </span>,
    );
  if (value.weather || value.temperature !== null)
    parts.push(
      <span key="w">
        {value.weather && <Icon name={value.weather} size={14} className={styles.ic} />}
        <b>
          {value.weather ? WEATHER_LABEL[value.weather] : ""}
          {value.temperature !== null && <span className="num"> {temp(value.temperature)}</span>}
        </b>
      </span>,
    );
  if (value.emotions.length)
    parts.push(
      <span key="e">
        {value.emotions.map((e, i) => (
          <span key={e.name}>
            {i ? "、" : ""}
            {e.name}
            {e.intensity ? <sup className="num">{e.intensity}</sup> : null}
          </span>
        ))}
      </span>,
    );
  const sep = parts.flatMap((p, i) => (i ? [<span key={"s" + i}>，</span>, p] : [p]));
  return (
    <p className={[styles.line, className].filter(Boolean).join(" ")}>
      {sep}
      {value.tags.length > 0 && <span className={styles.tags}>{value.tags.map((t) => "#" + t).join(" ")}</span>}
    </p>
  );
}
