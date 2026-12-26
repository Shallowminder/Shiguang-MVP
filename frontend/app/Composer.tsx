import { useEffect, useRef, useState } from "react";
import { Check, CloudOff, CalendarDays, Clock3, Save } from "lucide-react";
import { api, today, type Entry } from "./api";
import { withConsent } from "./consent";

import { Editor } from "./Editor";
import { type Extra, hasData, payload, useFiles, forget } from "./entries";
type Draft = Extra & {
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
}: {
  owner: string;
  saved: (id: string) => void;
}) {
  const prefix = "shiguang.draft." + owner + ".";
  const [generation, resetEditor] = useState(0);
  const [draft, set] = useState(() => fresh());
  const urls = useFiles(owner, draft.attachments || []);
  const [uploading, onBusy] = useState(false);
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
  const startBlank = useRef(
    new URLSearchParams(location.search).get("new") === "1",
  );
  useEffect(() => {
    try {
      if (startBlank.current) {
        list(read());
        history.replaceState(history.state, "", "/");
        return;
      }
      const [latest, ...rest] = read();
      if (latest) {
        storedId.current = latest.draft_id;
        set(latest);
        note("已恢复本机草稿 · 尚未提交");
      }
      list(rest);
    } catch {
      warn(storageWarning);
    } finally {
      ready(true);
    }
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
      if (warning && hasData(draft)) {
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
  function update(patch: Partial<Draft>, clear = false) {
    const next = clear
      ? fresh()
      : { ...draft, ...patch, draft_id: fresh().draft_id, updated: Date.now() };
    set(next);
    fail("");
    note("");
    try {
      if (hasData(next))
        localStorage.setItem(prefix + next.draft_id, JSON.stringify(next));
      if (storedId.current) localStorage.removeItem(prefix + storedId.current);
      storedId.current = hasData(next) ? next.draft_id : "";
      if (clear || patch.attachments) forget(owner, draft.attachments);
      warn("");
      note(hasData(next) ? "草稿仅存于本机 · 尚未提交" : "");
    } catch {
      warn(storageWarning);
    }
  }
  useEffect(() => {
    function create() {
      if (busy || uploading || !loaded || warning) return;
      try {
        list(read());
        storedId.current = "";
        set(fresh());
        fail("");
        note("");
        resetEditor((n) => n + 1);
        requestAnimationFrame(() => area.current?.focus());
      } catch {
        warn(storageWarning);
      }
    }
    window.addEventListener("shiguang:new", create);
    return () => window.removeEventListener("shiguang:new", create);
  }, [busy, uploading, loaded, warning, owner]);
  function switchDraft(id: string) {
    try {
      const items = read();
      const next = items.find((x) => x.draft_id === id);
      if (!next) return;
      storedId.current = next.draft_id;
      list(items.filter((x) => x !== next));
      set(next);
      resetEditor((n) => n + 1);
      fail("");
      note("已恢复本机草稿 · 尚未提交");
    } catch {
      warn(storageWarning);
    }
  }
  async function submit() {
    if (
      lock.current ||
      (!draft.content.trim() && !draft.attachments?.length) ||
      uploading ||
      !draft.record_date
    )
      return;
    lock.current = true;
    wait(true);
    fail("");
    try {
      const { draft_id, content, record_date } = draft;
      const files = draft.attachments || [];
      const r = await withConsent(
        {
          operation: "analyze",
          attachment_ids: files.map((a) => a.id),
          attachment_kinds: files.map((a) => a.kind),
          has_content: !!content.trim(),
        },
        content + (files.length ? "\n\n[附件] " + files.map((a) => a.kind).join("、") : ""),
        async (token) =>
          api<Entry>(
            "/records",
            {
              ...(await payload(owner, draft)),
              draft_id,
              content,
              record_date,
            },
            undefined,
            undefined,
            token,
          ),
      );
      if (!r?.id || r.content !== content || r.record_date !== record_date)
        throw Error("保存结果尚未确认。");
      try {
        if (storedId.current)
          localStorage.removeItem(prefix + storedId.current);
        storedId.current = "";
        forget(owner, draft.attachments);
        list(read());
        warn("");
      } catch {
        warn("记录已提交，但未能清理本机草稿，请核对后再处理。");
      }
      set(fresh());
      resetEditor((n) => n + 1);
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
      <section className="compose">
        <header className="document-bar">
          <CalendarDays size={16} />
          <label className="doc-date">
            {draft.record_date
              ? new Date(draft.record_date + "T12:00:00").toLocaleDateString(
                  "zh-CN",
                  {
                    year: "numeric",
                    month: "long",
                    day: "numeric",
                    weekday: "short",
                  },
                )
              : "选择日期"}
            <input
              aria-label="记录日期"
              type="date"
              disabled={busy || uploading}
              value={draft.record_date}
              onChange={(e) => update({ record_date: e.target.value })}
            />
          </label>
          <button
            className="date-shortcut"
            disabled={busy || uploading}
            onClick={() =>
              update({
                record_date:
                  draft.record_date === today() ? today(-1) : today(),
              })
            }
          >
            {draft.record_date === today() ? "昨天" : "今天"}
          </button>

          <Clock3 size={14} />
          <time>
            {new Date(draft.updated).toLocaleTimeString("zh-CN", {
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
            })}
          </time>
          <span className="doc-state">
            {busy
              ? "保存中"
              : warning
                ? "未暂存"
                : hasData(draft)
                  ? "本机草稿"
                  : message === "记录已保存"
                    ? "已保存"
                    : "新记录"}
          </span>
        </header>
        <Editor
          key={generation}
          value={draft}
          update={update}
          owner={owner}
          urls={urls}
          area={area}
          save={submit}
          onBusy={onBusy}
          disabled={busy || !loaded}
        />
        <div className="compose-actions">
          <div className="draft-line">
            {" "}
            <small role="status">
              {warning ? (
                <CloudOff size={14} />
              ) : message ? (
                <Check size={14} />
              ) : null}
              {warning || message || "草稿自动保存在此浏览器，提交后清除"}
            </small>
            {hasData(draft) && (
              <button
                disabled={busy || uploading}
                onClick={() => {
                  if (confirm("清除此份本机草稿？已提交的记录不会受到影响。")) {
                    update({}, true);
                    resetEditor((n) => n + 1);
                    area.current?.focus();
                  }
                }}
              >
                清除草稿
              </button>
            )}
            {others.length > 0 && (
              <select
                disabled={busy || uploading || !!warning}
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
          </div>
          <small className="ml-auto">
            {count}
            {draft.content.length > 11000 ? " / 12000" : ""} 字
          </small>
          <button
            className="primary"
            title="Ctrl / ⌘ + Enter"
            onClick={submit}
            disabled={
              busy ||
              !draft.record_date ||
              (!draft.content.trim() && !draft.attachments?.length) ||
              uploading
            }
          >
            <Save size={15} />
            {busy ? "保存中" : "保存记录"}
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
      </section>
    </>
  );
}
