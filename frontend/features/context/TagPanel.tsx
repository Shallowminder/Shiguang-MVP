"use client";
import { TagInput } from "../../ui/TagInput";
import type { Context } from "../../lib/types";
import styles from "./panels.module.css";

export function TagPanel({ value, onChange, recent, suggest }: { value: Context; onChange: (c: Context) => void; recent: string[]; suggest: (q: string) => Promise<string[]> }) {
  return (
    <>
      <h4 className={styles.title}>标签</h4>
      <TagInput label="标签" value={value.tags} onChange={(tags) => onChange({ ...value, tags })} recent={recent} suggest={suggest} placeholder="新标签，回车添加；中英文都可以" />
    </>
  );
}
