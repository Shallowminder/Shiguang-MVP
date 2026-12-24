"use client";
import type { ReactNode } from "react";
import { Icon } from "./Icon";
import { Popover, PopoverAnchor, usePopover } from "./Popover";
import styles from "./FilterBar.module.css";

export type Facet = {
  key: string;
  label: string;
  /** Number of active values, shown next to the label. */
  count?: number;
  /** Panel content; call close() after a choice that should dismiss it. */
  panel: (close: () => void) => ReactNode;
};
export type Chip = { key: string; label: string; onRemove: () => void };

/** Search field + facet buttons with popover panels + removable active-filter chips. */
export function FilterBar({ search, onSearch, searchLabel, placeholder, facets, chips, onClear, extra }: {
  search: string;
  onSearch: (q: string) => void;
  searchLabel: string;
  placeholder: string;
  facets: Facet[];
  chips: Chip[];
  onClear?: () => void;
  extra?: ReactNode;
}) {
  return (
    <div className={styles.bar}>
      <label className={styles.search}>
        <Icon name="search" size={17} />
        <span className="sr-only">{searchLabel}</span>
        <input type="search" value={search} placeholder={placeholder} onChange={(e) => onSearch(e.target.value)} />
      </label>
      <div className={styles.row}>
        {facets.map((f) => (
          <FacetButton key={f.key} facet={f} />
        ))}
        {extra}
      </div>
      {chips.length > 0 && (
        <div className={styles.chips}>
          {chips.map((c) => (
            <span key={c.key} className={styles.chip}>
              {c.label}
              <button type="button" aria-label={`移除筛选 ${c.label}`} onClick={c.onRemove}>
                <Icon name="close" size={12} />
              </button>
            </span>
          ))}
          {onClear && (
            <button type="button" className={styles.clear} onClick={onClear}>
              清除筛选
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function FacetButton({ facet }: { facet: Facet }) {
  const p = usePopover();
  return (
    <PopoverAnchor>
      <button ref={p.anchor} type="button" className={styles.facet} aria-expanded={p.open} data-on={facet.count ? "1" : undefined} onClick={p.toggle}>
        {facet.label}
        {facet.count ? <span className="num">{facet.count}</span> : null}
        <Icon name="chevd" size={13} />
      </button>
      <Popover open={p.open} onClose={p.close} anchor={p.anchor} label={facet.label}>
        {facet.panel(p.close)}
      </Popover>
    </PopoverAnchor>
  );
}
