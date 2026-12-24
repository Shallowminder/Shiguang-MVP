import Link from "next/link";
import { dateIn, timeIn, weekday } from "../../lib/time";
import type { JournalRecord } from "../../lib/types";
import { ContextLine } from "../context/ContextLine";
import styles from "./Records.module.css";

/** One record in the list: date in the gutter, text and context on the right. The whole row links to it. */
export function RecordRow({ r }: { r: JournalRecord }) {
  const time = r.occurred_at ? timeIn(new Date(r.occurred_at), r.timezone || "Asia/Shanghai") : "";
  const day = r.occurred_at ? dateIn(new Date(r.occurred_at), r.timezone || "Asia/Shanghai") : r.record_date;
  return (
    <Link href={`/records/${r.id}`} className={`spread ${styles.row}`}>
      <div className={`${styles.date} num`}>
        <span className={styles.d}>{+day.slice(8)}</span>
        <span className={styles.m}>
          {weekday(day)}
          {time && ` · ${time}`}
        </span>
      </div>
      <div className={styles.body}>
        <p className={styles.text}>{r.content}</p>
        <ContextLine value={r} />
      </div>
    </Link>
  );
}
