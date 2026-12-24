"use client";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { api } from "../../app/api";
import { useSession } from "../../shell/session";
import { Button, useToast } from "../../ui";
import { newId } from "../write/drafts";
import styles from "./Ai.module.css";

export type Source = { record_id: string; quote: string };
type Saved = { id: string; text: string };

const draftKey = (owner: string, key: string) => `shiguang.understand.${owner}.${key}`;

function read<T>(k: string, fallback: T): T {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    // Storage full or blocked: the text stays on screen and can still be saved.
  }
}

/**
 * "我的理解": the user's own words, kept per account and topic until saved, then stored as an idea.
 * `prefix` is put before the text (e.g. the question it answers); `inject` appends text the user chose to quote.
 */
export function Understanding({ topic, label = "我的理解", placeholder, prefix = "", source, sources = [], ideaLinks = [], inject, autoFocus }: {
  topic: string;
  label?: string;
  placeholder?: string;
  prefix?: string;
  source: "manual" | "explore" | "distill" | "excerpt";
  sources?: Source[];
  /** Cited ideas: /ideas only takes record sources, so these are linked to the new idea. */
  ideaLinks?: string[];
  inject?: { text: string; n: number } | null;
  autoFocus?: boolean;
}) {
  const { me } = useSession();
  const toast = useToast();
  const id = useId();
  const k = draftKey(me.id, topic);
  const [text, setText] = useState("");
  const [saved, setSaved] = useState<Saved[]>([]);
  const [busy, setBusy] = useState(false);
  const clientId = useRef(newId());
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const d = read<{ text: string; saved: Saved[] }>(k, { text: "", saved: [] });
    setText(d.text);
    setSaved(d.saved);
  }, [k]);
  useEffect(() => {
    if (!inject) return;
    setText((t) => {
      const next = (t.trim() ? t.trimEnd() + "\n" : "") + inject.text;
      write(k, { text: next, saved: read<{ saved: Saved[] }>(k, { saved: [] }).saved });
      return next;
    });
    area.current?.focus();
  }, [inject, k]);

  function change(v: string) {
    setText(v);
    write(k, { text: v, saved });
  }

  async function save() {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    try {
      const content = (prefix ? prefix + "\n" : "") + body;
      const idea = await api<{ id: string }>("/ideas", { content: content.slice(0, 4000), source, sources: dedupe(sources), client_id: clientId.current });
      for (const n of ideaLinks)
        await api("/links", { a: "i:" + idea.id, b: n, label: "来源", client_id: newId() }).catch(() => {
          // The idea is saved; a missing link only loses the pointer back, which the toast below admits.
          toast({ text: "点子已保存，但没能记下它和来源点子的关联", tone: "error" });
        });
      clientId.current = newId();
      const next = [...saved, { id: idea.id, text: body.slice(0, 40) }];
      setSaved(next);
      setText("");
      write(k, { text: "", saved: next });
      toast({ text: "已存入点子库" });
    } catch (e) {
      toast({ text: (e as Error).message, tone: "error", action: { label: "重试", onClick: save } });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.understand}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <textarea
        id={id}
        ref={area}
        className={styles.area}
        value={text}
        autoFocus={autoFocus}
        placeholder={placeholder || "用自己的话写下来。没存之前，它会留在这个浏览器里。"}
        maxLength={3800}
        onChange={(e) => change(e.target.value)}
      />
      {text.trim() && (
        <div className={styles.row}>
          <Button size="s" variant="secondary" icon="plus" loading={busy} onClick={save}>
            存入点子库
          </Button>
          <Button size="s" variant="quiet" onClick={() => change("")} disabled={busy}>
            清空
          </Button>
        </div>
      )}
      {saved.length > 0 && (
        <p className={styles.saved} role="status">
          已存入点子库：
          {saved.map((s, i) => (
            <span key={s.id}>
              {i ? "、" : ""}
              <Link href={`/ideas/${s.id}`}>“{s.text}{s.text.length >= 40 ? "…" : ""}”</Link>
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

function dedupe(list: Source[]) {
  const seen = new Set<string>();
  return list.filter((s) => {
    const k = s.record_id + "\n" + s.quote;
    if (seen.has(k) || !s.quote.trim()) return false;
    seen.add(k);
    return true;
  });
}
