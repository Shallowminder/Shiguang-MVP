import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, CloudOff } from "lucide-react";
import { api, today, type Entry } from "./api";
import { StarHint } from "./StarHint";

type Draft = {
  draft_id: string;
  content: string;
  record_date: string;
  updated: number;
};
function fresh(content = "", record_date = today()): Draft {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return {
    draft_id: Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
      "",
    ),
    content,
    record_date,
    updated: Date.now(),
  };
}

export function Composer({
  owner,
  saved,
  rows,
  open,
  explore,
}: {
  owner: string;
  saved: (id: string) => void;
  rows: Entry[];
  open: (id: string) => void;
  explore: (ids: string[]) => void;
}) {
  const prefix = "shiguang.draft." + owner + ".";
  const [draft, set] = useState(() => fresh());
  const [others, list] = useState<Draft[]>([]);
  const [warning, warn] = useState("");
  const [message, note] = useState("");
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [loaded, ready] = useState(false);
  const storedId = useRef("");
  const lock = useRef(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const storageWarning = "浏览器无法保存草稿。离开前请复制正文。";

  function read() {
    const found: Draft[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const item = JSON.parse(localStorage.getItem(key) || "null");
      if (
        item &&
        key === prefix + item.draft_id &&
        typeof item.content === "string" &&
        typeof item.record_date === "string"
      )
        found.push(item);
    }
    return found.sort((a, b) => b.updated - a.updated);
  }
  useEffect(() => {
    try {
      const [latest, ...rest] = read();
      if (latest) {
        storedId.current = latest.draft_id;
        set(latest);
        note("已恢复本机草稿 · 尚未提交");
      }
      list(rest);
    } catch {
      warn(storageWarning);
    }
    ready(true);
  }, [owner]);
  useEffect(() => {
    function changed(e: StorageEvent) {
      if (!e.key?.startsWith(prefix)) return;
      try {
        list(read().filter((d) => d.draft_id !== draft.draft_id));
        if (e.key === prefix + draft.draft_id && !e.newValue)
          note("其他窗口已更改或提交草稿，请先核对记录。");
      } catch {
        warn(storageWarning);
      }
    }
    function before(e: BeforeUnloadEvent) {
      if (warning && draft.content) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    window.addEventListener("storage", changed);
    window.addEventListener("beforeunload", before);
    return () => {
      window.removeEventListener("storage", changed);
      window.removeEventListener("beforeunload", before);
    };
  }, [draft, warning]);

  // Publish a new snapshot before retiring only the exact version we edited.
  // Two tabs editing the same snapshot can keep both branches.
  function update(content: string, date: string) {
    const next = fresh(content, date);
    set(next);
    fail("");
    note("");
    try {
      if (content)
        localStorage.setItem(prefix + next.draft_id, JSON.stringify(next));
      if (storedId.current) localStorage.removeItem(prefix + storedId.current);
      storedId.current = content ? next.draft_id : "";
      warn("");
      note(content ? "草稿仅存于本机 · 尚未提交" : "");
    } catch {
      warn(storageWarning);
    }
  }
  function switchDraft(id: string) {
    try {
      const items = read();
      const next = items.find((x) => x.draft_id === id);
      if (!next) return;
      storedId.current = next.draft_id;
      list(items.filter((x) => x !== next));
      set(next);
      fail("");
      note("已恢复本机草稿 · 尚未提交");
    } catch {
      warn(storageWarning);
    }
  }
  async function submit() {
    if (lock.current || !draft.content.trim() || !draft.record_date) return;
    lock.current = true;
    wait(true);
    fail("");
    try {
      const { draft_id, content, record_date } = draft;
      const r = await api<Entry>("/records", {
        draft_id,
        content,
        record_date,
      });
      if (!r?.id || r.content !== content || r.record_date !== record_date)
        throw Error("保存结果尚未确认。");
      try {
        if (storedId.current)
          localStorage.removeItem(prefix + storedId.current);
        storedId.current = "";
        list(read());
        warn("");
      } catch {
        warn("记录已提交，但未能清理本机草稿，请核对后再处理。");
      }
      set(fresh());
      note("记录已保存");
      saved(r.id);
    } catch (e) {
      fail((e as Error).message + " 输入已保留，原样重试不会重复提交。");
    } finally {
      wait(false);
      lock.current = false;
    }
  }
  const count = Array.from(draft.content).length;
  return (
    <>
      <div className="hero">
        <div className="relative">
          <p className="flex items-center">
            <span className="rule" />
            {new Date().toLocaleDateString("zh-CN", {
              year: "numeric",
              month: "long",
              day: "numeric",
              weekday: "long",
            })}
          </p>
          <h1>此刻，想记下什么？</h1>
        </div>
      </div>
      <section className="paper compose">
        <textarea
          ref={area}
          disabled={busy || !loaded}
          maxLength={12000}
          value={draft.content}
          onChange={(e) => update(e.target.value, draft.record_date)}
          onKeyDown={(e) => {
            if (
              (e.ctrlKey || e.metaKey) &&
              e.key === "Enter" &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder="一件小事，一个念头，或是此刻的心情…"
          aria-label="记录正文"
        />
        <div className="compose-actions">
          <input
            aria-label="记录日期"
            type="date"
            disabled={busy}
            value={draft.record_date}
            onChange={(e) => update(draft.content, e.target.value)}
          />
          <button
            className="date-shortcut"
            disabled={busy}
            onClick={() =>
              update(
                draft.content,
                draft.record_date === today() ? today(-1) : today(),
              )
            }
          >
            {draft.record_date === today() ? "昨天" : "今天"}
          </button>
          <small className="ml-auto">
            {count}
            {draft.content.length > 11000 ? " / 12000" : ""} 字
          </small>
          <button
            className="primary"
            title="Ctrl / ⌘ + Enter"
            onClick={submit}
            disabled={busy || !draft.record_date || !draft.content.trim()}
          >
            {busy ? "保存中" : "保存记录"} <ArrowUpRight size={16} />
          </button>
        </div>
        <footer className="draft-line">
          <small role="status">
            {warning ? (
              <CloudOff size={14} />
            ) : message ? (
              <Check size={14} />
            ) : null}
            {warning || message || "草稿自动保存在此浏览器，提交后清除"}
          </small>
          {draft.content && (
            <button
              disabled={busy}
              onClick={() => {
                if (confirm("清除此份本机草稿？已提交的记录不会受到影响。")) {
                  update("", today());
                  area.current?.focus();
                }
              }}
            >
              清除草稿
            </button>
          )}
          {others.length > 0 && (
            <select
              disabled={busy || !!warning}
              value=""
              aria-label="切换草稿"
              onChange={(e) => switchDraft(e.target.value)}
            >
              <option value="" disabled>
                其他本机草稿（{others.length}）
              </option>
              {others.map((x) => (
                <option key={x.draft_id} value={x.draft_id}>
                  {x.record_date} · {x.content.slice(0, 18)}
                </option>
              ))}
            </select>
          )}
        </footer>
        {error && <p role="alert">{error}</p>}
      </section>
      <StarHint
        content={draft.content}
        rows={rows}
        open={open}
        explore={explore}
      />
    </>
  );
}
