"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { ApiError, api } from "../../app/api";
import type { Context, JournalRecord } from "../../lib/types";
import { Button } from "../../ui";
import { ContextSentence, recordDateOf } from "../context/ContextSentence";
import styles from "./RecordView.module.css";

const CONTEXT_KEYS = ["place_name", "place_lat", "place_lng", "weather", "temperature", "emotions", "tags", "occurred_at", "timezone"] as const;

/** Edit text and context together. Sends the full context so related fields always change as a set. */
export function RecordEditor({ record, onSaved, onCancel }: { record: JournalRecord; onSaved: (r: JournalRecord) => void; onCancel: () => void }) {
  const [content, setContent] = useState(record.content);
  const [ctx, setCtx] = useState<Context>(() => Object.fromEntries(CONTEXT_KEYS.map((k) => [k, record[k]])) as Context);
  const [date, setDate] = useState(record.occurred_at ? "" : record.record_date);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; stale: boolean } | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = area.current!;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, [content]);

  async function save() {
    if (busy || !content.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<JournalRecord>(
        `/records/${record.id}`,
        { content, record_date: recordDateOf(ctx, date, record.record_date), version: record.version, ...ctx },
        "PUT",
      );
      onSaved(r);
    } catch (e) {
      const err = e as ApiError;
      setError({ text: err.message, stale: err.status === 409 });
      setBusy(false);
    }
  }
  return (
    <div className={styles.editor}>
      <textarea
        ref={area}
        className={styles.editArea}
        value={content}
        maxLength={12000}
        aria-label="正文"
        onChange={(e) => setContent(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) save();
          if (e.key === "Escape") onCancel();
        }}
      />
      <ContextSentence
        mode="edit"
        value={ctx}
        onChange={setCtx}
        date={date}
        recordedAt={record.created_at}
        onWhen={(w) => {
          setCtx(w.ctx);
          setDate(w.date);
        }}
      />
      {error && (
        <p className={styles.error} role="alert">
          {error.text}
          {error.stale && (
            <Button size="s" variant="quiet" onClick={() => location.reload()}>
              重新打开
            </Button>
          )}
        </p>
      )}
      <div className={styles.editActions}>
        <Button variant="primary" onClick={save} loading={busy} disabled={!content.trim()}>
          保存修改
        </Button>
        <Button variant="quiet" onClick={onCancel} disabled={busy}>
          取消
        </Button>
      </div>
    </div>
  );
}
