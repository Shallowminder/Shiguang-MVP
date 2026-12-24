import { ChevronRight } from "lucide-react";
import type { Entry } from "./api";
import type { Source } from "./match";
import styles from "./Explore.module.css";

/** A dated excerpt that leads back to its original record. */
export function Cite({
  source,
  rows,
  open,
}: {
  source: Source;
  rows: Entry[];
  open: (id: string) => void;
}) {
  if (source.gone)
    return (
      <div className={styles.cite}>
        <small>{source.date} · 来源记录已删除</small>
      </div>
    );
  const row = rows.find((r) => r.id === source.id);
  return (
    <div className={styles.cite}>
      <div className={styles.citeHead}>
        <time dateTime={source.date}>{source.date}</time>
        <button type="button" onClick={() => open(source.id)}>
          查看原文
          <ChevronRight size={13} />
        </button>
      </div>
      <blockquote>「{source.quote}」</blockquote>
      {row && !row.content.includes(source.quote) && (
        <small>原文后来有改动，这里保留的是当时的摘录。</small>
      )}
    </div>
  );
}
