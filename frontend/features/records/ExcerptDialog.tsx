"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { api } from "../../app/api";
import { Button, Dialog, useToast } from "../../ui";
import { newId } from "../write/drafts";
import { sentences } from "./sentences";
import styles from "./RecordView.module.css";

/** Pick one sentence of the original and keep it in the idea library (POST /ideas, source=excerpt). */
export function ExcerptDialog({ open, onClose, recordId, content }: { open: boolean; onClose: () => void; recordId: string; content: string }) {
  const toast = useToast();
  const router = useRouter();
  const [pick, setPick] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const clientId = useRef(newId()); // stable per dialog: a double click or retry creates one idea
  const list = sentences(content);

  async function save() {
    if (pick === null || busy) return;
    const quote = list[pick];
    setBusy(true);
    try {
      const idea = await api<{ id: string }>("/ideas", { content: quote, source: "excerpt", sources: [{ record_id: recordId, quote }], client_id: clientId.current });
      clientId.current = newId();
      onClose();
      setPick(null);
      toast({ text: "已摘到点子库", action: { label: "查看", onClick: () => router.push(`/ideas/${idea.id}`) } });
    } catch (e) {
      toast({ text: (e as Error).message, tone: "error", action: { label: "重试", onClick: save } });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="摘一句到点子库"
      footer={
        <>
          <Button variant="quiet" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" onClick={save} disabled={pick === null} loading={busy}>
            摘下这句
          </Button>
        </>
      }
    >
      <p className={styles.dialogHint}>选一句原文，它会原样收进点子库，并记下出处。</p>
      <div role="radiogroup" aria-label="选择一句" className={styles.sentences}>
        {list.map((s, i) => (
          <button key={i} type="button" role="radio" aria-checked={pick === i} className={styles.sentence} onClick={() => setPick(i)}>
            {s}
          </button>
        ))}
      </div>
    </Dialog>
  );
}
