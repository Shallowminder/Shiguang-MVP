/**
 * Draft storage in localStorage, one key per snapshot: `shiguang.draft.<owner>.<draft_id>`.
 * v2 drafts hold the full context; v1 drafts ({draft_id, content, record_date}) still load
 * and are replayed exactly as they were (no invented time or context).
 */
import { EMPTY_CONTEXT, type Context } from "../../lib/types";

/** The POST /records body. Frozen into the draft on the first attempt so retries replay it byte for byte. */
export type SubmitBody = Partial<Context> & { draft_id: string; content: string; record_date: string };

export type Draft = {
  v: 2;
  draft_id: string;
  content: string;
  record_date: string;
  updated: number;
  ctx: Context;
  /** Loaded from a v1 draft and not edited since: replay without context fields. */
  legacy?: boolean;
  frozen?: SubmitBody;
};

export const draftPrefix = (owner: string) => `shiguang.draft.${owner}.`;

export function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function freshDraft(content = "", ctx: Context = EMPTY_CONTEXT, record_date = ""): Draft {
  return { v: 2, draft_id: newId(), content, record_date, updated: Date.now(), ctx };
}

export function hasContext(c: Context) {
  return !!(c.place_name || c.weather || c.temperature !== null || c.emotions.length || c.tags.length || c.occurred_at);
}

function parse(key: string, raw: string | null, prefix: string): Draft | null {
  const item = JSON.parse(raw || "null");
  if (!item || key !== prefix + item.draft_id || typeof item.content !== "string" || typeof item.record_date !== "string") return null;
  if (item.v === 2 && item.ctx) return { ...item, ctx: { ...EMPTY_CONTEXT, ...item.ctx } };
  return { v: 2, draft_id: item.draft_id, content: item.content, record_date: item.record_date, updated: item.updated || 0, ctx: EMPTY_CONTEXT, legacy: true };
}

/** All drafts of this account, newest first. Throws when storage is unavailable. */
export function readDrafts(owner: string): Draft[] {
  const prefix = draftPrefix(owner);
  const found: Draft[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(prefix)) continue;
    try {
      const d = parse(key, localStorage.getItem(key), prefix);
      if (d) found.push(d);
    } catch {
      // A corrupt entry must not hide the others.
    }
  }
  return found.sort((a, b) => b.updated - a.updated);
}

export function storeDraft(owner: string, d: Draft) {
  localStorage.setItem(draftPrefix(owner) + d.draft_id, JSON.stringify(d));
}
export function dropDraft(owner: string, id: string) {
  localStorage.removeItem(draftPrefix(owner) + id);
}
