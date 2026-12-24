"use client";
import { useState } from "react";
import { api } from "../../app/api";
import type { Fact } from "../../lib/types";
import { Button, Icon, TextField, useToast } from "../../ui";
import { FACT_LABEL } from "../context/labels";
import styles from "./RecordView.module.css";

type Review = { status: Fact["confirmation_status"]; content?: string };

/**
 * Layer 4 (what the user accepted) and layer 3 (system clues, folded by default).
 * Clues only become "你认可的认识" through the user's own action.
 */
export function FactsSection({ recordId, facts, onChange }: { recordId: string; facts: Fact[]; onChange: (f: Fact) => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [fixing, setFixing] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState("");
  const accepted = facts.filter((f) => f.confirmation_status === "confirmed");
  const clues = facts.filter((f) => f.confirmation_status === "pending");

  async function review(f: Fact, r: Review, undo?: () => void) {
    setBusy(f.id);
    try {
      const updated = await api<Fact>(
        `/records/${recordId}/facts/${f.id}`,
        { ...r, expected_status: f.confirmation_status, expected_content: f.fact_content },
        "PATCH",
      );
      onChange({ ...f, ...updated, user_corrected: r.content !== undefined || f.user_corrected });
      setFixing(null);
      if (undo) toast({ text: r.status === "rejected" ? "已标记为不对" : "已认可", action: { label: "撤销", onClick: undo } });
    } catch (e) {
      toast({ text: (e as Error).message, tone: "error" });
    } finally {
      setBusy("");
    }
  }
  const undoTo = (f: Fact, next: Fact["confirmation_status"]) => () =>
    review({ ...f, confirmation_status: next }, { status: "pending" });

  return (
    <>
      <section className={styles.block} aria-labelledby="accepted-h">
        <h2 id="accepted-h" className={styles.blockTitle}>
          你认可的认识
        </h2>
        {accepted.length ? (
          accepted.map((f) => (
            <div key={f.id} className={styles.accepted}>
              <p>“{f.fact_content}”</p>
              <span className={styles.pullMeta}>
                {f.user_corrected ? "你修正过" : "你认可的"} · 依据原文“{f.source_quote}”
              </span>
            </div>
          ))
        ) : (
          <p className="hint">还没有。系统线索要经你认可才会出现在这里。</p>
        )}
      </section>
      {clues.length > 0 && (
        <section className={styles.block}>
          <button type="button" className={styles.disclose} aria-expanded={open} aria-controls="clues" onClick={() => setOpen(!open)}>
            <Icon name={open ? "chevd" : "chev"} size={14} />
            系统线索（未经你确认，默认收起）<span className="num">· {clues.length}</span>
          </button>
          {open && (
            <ul id="clues" className={styles.clues}>
              {clues.map((f) => (
                <li key={f.id}>
                  <span className={styles.clueKind}>{FACT_LABEL[f.fact_type] || "线索"}</span>
                  {fixing?.id === f.id ? (
                    <form
                      className={styles.fix}
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (fixing.text.trim()) review(f, { status: "confirmed", content: fixing.text.trim() });
                      }}
                    >
                      <TextField label="修正为" hideLabel value={fixing.text} maxLength={300} autoFocus onChange={(e) => setFixing({ id: f.id, text: e.target.value })} />
                      <Button size="s" type="submit" variant="primary" loading={busy === f.id} disabled={!fixing.text.trim()}>
                        保存修正
                      </Button>
                      <Button size="s" variant="quiet" onClick={() => setFixing(null)}>
                        取消
                      </Button>
                    </form>
                  ) : (
                    <>
                      <p className={styles.clueText}>{f.fact_content}</p>
                      <span className={styles.pullMeta}>依据原文“{f.source_quote}”</span>
                      <span className={styles.clueActions}>
                        <Button size="s" variant="quiet" disabled={!!busy} onClick={() => review(f, { status: "confirmed" }, undoTo(f, "confirmed"))}>
                          认可
                        </Button>
                        <Button size="s" variant="quiet" disabled={!!busy} onClick={() => setFixing({ id: f.id, text: f.fact_content })}>
                          修正
                        </Button>
                        <Button size="s" variant="quiet" disabled={!!busy} onClick={() => review(f, { status: "rejected" }, undoTo(f, "rejected"))}>
                          不对
                        </Button>
                      </span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
