import { useEffect, useMemo, useState } from "react";
import { Sparkle } from "lucide-react";
import type { Entry } from "./api";
import { Cite } from "./Cite";
import { findRelated, indexText, type Match } from "./match";
import styles from "./Explore.module.css";

/** Quiet by default. The star appears only when the draft has real matches. */
export function StarHint({
  content,
  rows,
  open,
  explore,
}: {
  content: string;
  rows: Entry[];
  open: (id: string) => void;
  explore: (ids: string[]) => void;
}) {
  const items = useMemo(() => rows.map(indexText), [rows]);
  const [matches, list] = useState<Match[]>([]);
  const [shown, show] = useState(false);
  const [muted, mute] = useState(false);
  const blank = !content.trim();
  useEffect(() => {
    if (blank) {
      list([]);
      show(false);
      mute(false);
      return;
    }
    const timer = setTimeout(() => list(findRelated(content, items)), 700);
    return () => clearTimeout(timer);
  }, [content, blank, items]);
  const lit = !blank && !muted && matches.length > 0;
  return (
    <section className={styles.hint} aria-label="自我探索">
      <div className={styles.hintLine}>
        <div aria-live="polite">
          {lit && (
            <button
              type="button"
              className={styles.star}
              aria-expanded={shown}
              onClick={() => show(!shown)}
            >
              <Sparkle size={15} />
              {matches.length} 段过往与此刻有关
            </button>
          )}
        </div>
        <button
          type="button"
          className={styles.enter}
          onClick={() => explore([])}
        >
          自我探索
        </button>
      </div>
      {lit && shown && (
        <div className={styles.related}>
          <small>
            在本机按相同词语匹配最近 {rows.length} 条记录，草稿未发送。
          </small>
          {matches.map((m) => (
            <div key={m.row.id}>
              <small className={styles.terms}>
                共同提到：{m.terms.join("、")}
              </small>
              <Cite
                source={{
                  id: m.row.id,
                  date: m.row.record_date,
                  quote: m.quote,
                }}
                rows={rows}
                open={open}
              />
            </div>
          ))}
          <div className={styles.actions}>
            <button
              type="button"
              onClick={() => explore(matches.map((m) => m.row.id))}
            >
              带着这些记录去探索
            </button>
            <button type="button" onClick={() => mute(true)}>
              暂不提示
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
