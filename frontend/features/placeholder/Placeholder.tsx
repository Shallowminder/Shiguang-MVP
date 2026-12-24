import { EmptyState } from "../../ui";
import styles from "./Placeholder.module.css";

/** Minimal page frame for routes another engineer will build. */
export function Placeholder({ title, lede }: { title: string; lede: string }) {
  return (
    <section className="leaf">
      <div className={`spread ${styles.head}`}>
        <h1 className={styles.title}>{title}</h1>
        <div>
          <p className={styles.lede}>{lede}</p>
          <EmptyState title="这一页正在整理中" />
        </div>
      </div>
    </section>
  );
}
