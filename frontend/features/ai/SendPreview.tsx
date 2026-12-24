"use client";
import { useState } from "react";
import { md } from "../../lib/time";
import { Button } from "../../ui";
import { PRIVACY_TEXT } from "../settings/Settings";
import type { Preview } from "./types";
import type { AiError } from "./useAiFlow";
import styles from "./Ai.module.css";

const KIND = { record: "日记", idea: "点子", memory: "你认可的认识" } as const;

/** The exact materials a run would send, listed before the user agrees. */
export function SentList({ preview, total }: { preview: Preview; total?: number }) {
  const [open, setOpen] = useState<Record<number, boolean>>({});
  return (
    <>
      {preview.question && (
        <p className={styles.sentQ}>
          <span className={styles.k}>问题</span>“{preview.question}”
        </p>
      )}
      <ol className={styles.sent}>
        {preview.materials.map((m, i) => {
          const long = m.text.length > 90;
          return (
            <li key={m.node + i}>
              <span className={`${styles.k} num`}>
                {md(m.date)} · {KIND[m.kind]}
              </span>
              <span className={styles.sentText}>{long && !open[i] ? m.text.slice(0, 90) + "…" : m.text}</span>
              {long && (
                <button type="button" className={styles.more} onClick={() => setOpen({ ...open, [i]: !open[i] })}>
                  {open[i] ? "收起" : "展开全文"}
                </button>
              )}
            </li>
          );
        })}
      </ol>
      <p className="hint num">
        共 {preview.materials.length} 段，约 {preview.chars} 字
        {preview.truncated ? `。内容较多，${total ? `你选了 ${total} 段，` : ""}只发送上面列出的部分，长文只发送开头。` : "。"}
      </p>
    </>
  );
}

/** Preview panel: what will be sent, the privacy sentence, and the only button that sends. */
export function SendPreview({ preview, error, running, total, onConfirm, onCancel, onRepreview }: {
  preview: Preview | null;
  error: AiError | null;
  running: boolean;
  total?: number;
  onConfirm: () => void;
  onCancel: () => void;
  onRepreview: () => void;
}) {
  if (!preview)
    return error?.kind === "stale" || error?.kind === "preview" ? (
      <div className={styles.panel} role="alert">
        <p className={styles.err}>{error.text}</p>
        <Button size="s" onClick={onRepreview}>
          重新查看将发送的内容
        </Button>
      </div>
    ) : null;
  return (
    <div className={styles.panel} role="region" aria-label="将发送的内容">
      <h3 className={styles.panelTitle}>{preview.cached ? "这组内容已经分析过" : "确认后将发送给 DeepSeek"}</h3>
      <SentList preview={preview} total={total} />
      <p className={styles.privacy} data-privacy>
        {PRIVACY_TEXT}
      </p>
      {preview.cached && <p className="hint">这组原文和问题之前已经分析过，确认后直接显示上次的结果，不会再次发送。</p>}
      {error && (
        <p className={styles.err} role="alert">
          {error.text}
          {error.kind === "fail" ? " 这次没有结果。你的问题、选择和已有结果都还在；点“重试”会再发送一次上面的内容。" : ""}
        </p>
      )}
      <div className={styles.actions}>
        <Button variant="quiet" onClick={onCancel} disabled={running}>
          取消
        </Button>
        <Button variant="secondary" onClick={onConfirm} loading={running} data-send>
          {error?.kind === "fail" || error?.kind === "busy" ? "重试" : preview.cached ? "查看上次的结果" : "确认发送"}
        </Button>
      </div>
    </div>
  );
}
