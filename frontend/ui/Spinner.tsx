import styles from "./Spinner.module.css";

/** Small rotating arc. Pass `label` when it stands alone so screen readers announce it. */
export function Spinner({ size = 18, label }: { size?: number; label?: string }) {
  return (
    <span className={styles.wrap} role={label ? "status" : undefined}>
      <svg className={styles.spin} width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeOpacity=".2" strokeWidth="1.6" />
        <path d="M12 3.5a8.5 8.5 0 0 1 8.5 8.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      {label && <span className={styles.label}>{label}</span>}
    </span>
  );
}

/** Quiet full-block loading line used while a page's data arrives. */
export function Loading({ label = "正在打开…" }: { label?: string }) {
  return (
    <div className={styles.block}>
      <Spinner size={16} label={label} />
    </div>
  );
}
