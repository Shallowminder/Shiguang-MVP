"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, api } from "../../app/api";
import { EMPTY_CONTEXT, type Context, type JournalRecord } from "../../lib/types";
import { invalidateRecords } from "../records/cache";
import { dropDraft, freshDraft, hasContext, readDrafts, storeDraft, type Draft } from "./drafts";
import { buildBody, confirms } from "./submit";

type Status = {
  saving: boolean;
  /** Last save failure, already phrased for the user. */
  error: string;
  /** Id of the record just saved, for the quiet "查看" link. */
  savedId: string;
  /** Storage problem: the draft only lives in this tab. */
  warning: string;
  /** Neutral one-liner, e.g. a restored draft. */
  notice: string;
};

type WriteStore = Status & {
  draft: Draft;
  others: Draft[];
  ready: boolean;
  /** record_date: pass "" to drop a restored date-only day (back to "now"). */
  edit: (content: string, ctx: Context, record_date?: string) => void;
  switchTo: (id: string) => void;
  discard: () => void;
  submit: () => Promise<boolean>;
  dismissSaved: () => void;
};

const Ctx = createContext<WriteStore | null>(null);

export function useWrite() {
  const s = useContext(Ctx);
  if (!s) throw new Error("useWrite outside WriteProvider");
  return s;
}

const STORAGE_WARNING = "浏览器无法保存草稿。离开前请复制正文。";
const blank: Status = { saving: false, error: "", savedId: "", warning: "", notice: "" };

/**
 * Holds the composer's draft above the pages, so switching pages mid-sentence or mid-save
 * loses nothing. Every edit publishes a new snapshot before retiring the one it replaced,
 * so two tabs editing the same draft keep both branches (see drafts.ts).
 */
export function WriteProvider({ owner, children }: { owner: string; children: ReactNode }) {
  const [draft, setDraft] = useState<Draft>(() => freshDraft());
  const [others, setOthers] = useState<Draft[]>([]);
  const [status, setStatus] = useState<Status>(blank);
  const [ready, setReady] = useState(false);
  const stored = useRef("");
  const lock = useRef(false);
  const current = useRef(draft);
  current.current = draft;
  const patch = (p: Partial<Status>) => setStatus((s) => ({ ...s, ...p }));

  useEffect(() => {
    try {
      const [latest, ...rest] = readDrafts(owner);
      if (latest) {
        stored.current = latest.draft_id;
        setDraft(latest);
        patch({ notice: "草稿已恢复，尚未保存" });
      }
      setOthers(rest);
    } catch {
      patch({ warning: STORAGE_WARNING });
    }
    setReady(true);
  }, [owner]);

  useEffect(() => {
    function changed(e: StorageEvent) {
      if (!e.key?.startsWith(`shiguang.draft.${owner}.`)) return;
      try {
        const id = current.current.draft_id;
        setOthers(readDrafts(owner).filter((d) => d.draft_id !== id));
        if (e.key.endsWith(id) && !e.newValue) patch({ notice: "另一个窗口已更改或保存这份草稿，请先核对时光记录。" });
      } catch {
        patch({ warning: STORAGE_WARNING });
      }
    }
    function leaving(e: BeforeUnloadEvent) {
      if ((status.warning || status.saving) && current.current.content) e.preventDefault();
    }
    addEventListener("storage", changed);
    addEventListener("beforeunload", leaving);
    return () => {
      removeEventListener("storage", changed);
      removeEventListener("beforeunload", leaving);
    };
  }, [owner, status.warning, status.saving]);

  const edit = useCallback(
    (content: string, ctx: Context, record_date = current.current.record_date) => {
      const next = freshDraft(content, ctx, ctx.occurred_at ? "" : record_date);
      setDraft(next);
      patch({ error: "", notice: "", savedId: "" });
      try {
        const keep = !!content || hasContext(ctx);
        if (keep) storeDraft(owner, next);
        if (stored.current) dropDraft(owner, stored.current);
        stored.current = keep ? next.draft_id : "";
        patch({ warning: "" });
      } catch {
        patch({ warning: STORAGE_WARNING });
      }
    },
    [owner],
  );

  const switchTo = useCallback(
    (id: string) => {
      try {
        const all = readDrafts(owner);
        const next = all.find((d) => d.draft_id === id);
        if (!next) return;
        // Keep the one we leave: it is already stored under its own key.
        stored.current = next.draft_id;
        setOthers(all.filter((d) => d !== next));
        setDraft(next);
        patch({ error: "", savedId: "", notice: "已换到另一份草稿，尚未保存" });
      } catch {
        patch({ warning: STORAGE_WARNING });
      }
    },
    [owner],
  );

  const discard = useCallback(() => {
    try {
      if (stored.current) dropDraft(owner, stored.current);
      stored.current = "";
      setOthers(readDrafts(owner));
    } catch {
      patch({ warning: STORAGE_WARNING });
    }
    setDraft(freshDraft());
    patch({ error: "", notice: "", savedId: "" });
  }, [owner]);

  const submit = useCallback(async () => {
    const d = current.current;
    if (lock.current || !d.content.trim()) return false;
    lock.current = true;
    const body = buildBody(d);
    // Freeze the exact request so a retry after a lost response replays the same draft.
    const frozen: Draft = { ...d, frozen: body, record_date: body.record_date };
    setDraft(frozen);
    try {
      storeDraft(owner, frozen);
      stored.current = frozen.draft_id;
    } catch {
      patch({ warning: STORAGE_WARNING });
    }
    patch({ saving: true, error: "", notice: "", savedId: "" });
    try {
      const r = await api<JournalRecord>("/records", body);
      if (!confirms(r, body)) throw new ApiError("保存结果尚未确认。", 200);
      try {
        dropDraft(owner, frozen.draft_id);
        stored.current = "";
        setOthers(readDrafts(owner));
      } catch {
        patch({ warning: "记录已保存，但未能清理草稿，请核对后再处理。" });
      }
      invalidateRecords();
      setDraft(freshDraft("", EMPTY_CONTEXT));
      patch({ saving: false, savedId: r.id });
      return true;
    } catch (e) {
      const err = e as ApiError;
      const tail = err.status === 409 || err.status === 410 ? "" : " 内容已保留，可以直接重试，不会重复保存。";
      patch({ saving: false, error: err.message + tail });
      return false;
    } finally {
      lock.current = false;
    }
  }, [owner]);

  const dismissSaved = useCallback(() => patch({ savedId: "" }), []);

  return <Ctx.Provider value={{ ...status, draft, others, ready, edit, switchTo, discard, submit, dismissSaved }}>{children}</Ctx.Provider>;
}
