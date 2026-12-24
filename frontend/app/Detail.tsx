import { useEffect, useRef, useState } from "react";
import { X, ChevronRight } from "lucide-react";
import { api, Entry } from "./api";

import { labels, reviewFact, type Fact } from "./MemoryShelf";
type DetailData = {
  record: Entry;
  facts: (Fact & { confidence: number })[];
  related?: Entry[];
};
export function Detail({
  id,
  focus,
  editFocus,
  close,
  changed,
  open,
  removed,
  extract,
}: {
  id: string;
  focus?: string;
  editFocus?: boolean;
  close: () => void;
  changed: () => void;
  open: (id: string) => void;
  removed: (id: string) => void;
  extract: (entry: Entry) => void;
}) {
  const modal = useRef<HTMLDialogElement>(null),
    [data, set] = useState<DetailData>(),
    [err, error] = useState(""),
    [busy, wait] = useState(false);
  const [edit, draft] = useState<Entry | null>(null);
  const [editingFactId, setEditingFactId] = useState<string | null>(null);
  const [factDraft, setFactDraft] = useState("");
  const path = "/records/" + id;
  const request = useRef(0);
  const focused = useRef(false);
  useEffect(() => {
    if (!focus || !data || focused.current) return;
    focused.current = true;
    const f = data.facts.find((x) => x.id === focus);
    if (!f) {
      error("这条记忆已经发生变化，请返回列表刷新。");
      return;
    }
    if (editFocus) beginFactEdit(f);
    requestAnimationFrame(() =>
      document
        .getElementById("fact-" + focus)
        ?.scrollIntoView({ block: "center" }),
    );
  }, [data, focus, editFocus]);
  function leave() {
    if (busy) return;
    if ((edit || editingFactId) && !confirm("放弃尚未保存的修改？")) return;
    close();
  }
  async function load() {
    const seq = ++request.current;
    const result = await api<DetailData>(path);
    if (seq === request.current) {
      set(result);
      error("");
    }
  }
  useEffect(() => {
    modal.current?.showModal();
    load().catch((e) => error(e.message));
  }, [id]);
  useEffect(() => {
    if (
      !busy &&
      !edit &&
      !editingFactId &&
      data?.record.processing_status === "pending"
    ) {
      const i = setTimeout(() => load().catch((e) => error(e.message)), 1600);
      return () => clearTimeout(i);
    }
  }, [data, busy, edit, editingFactId]);
  async function run(fn: () => Promise<unknown>, remove = false) {
    request.current++;
    wait(true);
    error("");
    try {
      await fn();
      draft(null);
      setEditingFactId(null);
      if (remove) removed(id);
      changed();
      if (remove) close();
      else await load();
    } catch (e) {
      error((e as Error).message);
    } finally {
      wait(false);
    }
  }
  function review(f: Fact, status: string) {
    run(() => reviewFact(id, f, status));
  }
  function beginFactEdit(f: Fact) {
    setEditingFactId(f.id);
    setFactDraft(f.fact_content);
    error("");
  }
  function saveFactEdit(f: Fact) {
    const content = factDraft.trim();
    if (!content) {
      error("记忆内容不能为空。");
      return;
    }
    if (content.length > 300) {
      error("单条记忆最多 300 个字符。");
      return;
    }
    run(() => reviewFact(id, f, "confirmed", content));
  }
  const r = data?.record;
  return (
    <dialog
      ref={modal}
      className="entry-detail"
      onCancel={(e) => {
        e.preventDefault();
        leave();
      }}
    >
      <div className="headline">
        <h2>{r?.record_date || "打开记录"}</h2>
        <button aria-label="关闭" disabled={busy} onClick={leave}>
          <X />
        </button>
      </div>
      {!data && !err && <p role="status">正在打开原文…</p>}
      {err && (
        <p role="alert">
          {err}{" "}
          {!edit && !editingFactId && (
            <button onClick={() => load().catch((e) => error(e.message))}>
              重新读取
            </button>
          )}
        </p>
      )}
      {r && (
        <fieldset disabled={busy} className="space-y-4 pt-4">
          {edit ? (
            <>
              <input
                type="date"
                value={edit.record_date}
                onChange={(e) =>
                  draft({ ...edit, record_date: e.target.value })
                }
              />
              <textarea
                rows={6}
                maxLength={12000}
                value={edit.content}
                onChange={(e) => draft({ ...edit, content: e.target.value })}
              />
              <p>保存后将清除旧提取和修正，重新处理原文。</p>
              <button
                className="primary"
                disabled={
                  !edit.record_date ||
                  !edit.content.trim() ||
                  (edit.content === r.content &&
                    edit.record_date === r.record_date)
                }
                onClick={() => run(() => api(path, edit, "PUT"))}
              >
                保存修改
              </button>{" "}
              <button className="ghost" onClick={() => draft(null)}>
                取消
              </button>
            </>
          ) : (
            <>
              <article className="whitespace-pre-wrap text-base">
                {r.content}
              </article>
              <div className="flex flex-wrap gap-4 text-sm">
                <button disabled={!!editingFactId} onClick={() => draft(r)}>
                  编辑原文
                </button>
                <button disabled={!!editingFactId} onClick={() => extract(r)}>
                  摘为点子
                </button>
                <button
                  className="danger"
                  disabled={!!editingFactId}
                  onClick={() =>
                    confirm(
                      "永久删除原文、提取信息和向量？此浏览器中引用它的摘录和关联也会清除，点子和纠正里的文字会保留。",
                    ) &&
                    run(() => api(path, undefined, "DELETE"), true)
                  }
                >
                  删除
                </button>
                <small className="ml-auto">
                  写于 {new Date(r.created_at).toLocaleString("zh-CN")}
                </small>
              </div>
              <div className="headline">
                <h2>记忆线索</h2>
                <button
                  className="link"
                  disabled={!!editingFactId}
                  onClick={() => run(() => api(path + "/retry", {}))}
                >
                  重新处理
                </button>
              </div>
              <p>
                {
                  (
                    {
                      pending: "原文已保存，正在整理…",
                      failed: "信息提取失败，原文已保存，可重新处理。",
                      partial: "向量生成失败，可按关键词检索或重新处理。",
                      ready: "请核对以下理解，你可以随时修正。",
                    } as Record<string, string>
                  )[r.processing_status]
                }
              </p>
              {data?.facts.map((f) => (
                <div
                  key={f.id}
                  id={"fact-" + f.id}
                  data-state={f.confirmation_status}
                  className={
                    "fact space-y-2" + (focus === f.id ? " selected-fact" : "")
                  }
                >
                  <small>
                    {labels[f.fact_type] || "记忆"} ·{" "}
                    {f.provider === "mock"
                      ? "Mock 规则"
                      : "DeepSeek · 原始置信度 " +
                        Math.round(f.confidence * 100) +
                        "%"}{" "}
                    ·{" "}
                    {f.confirmation_status === "confirmed"
                      ? f.user_corrected
                        ? "你已修正"
                        : "已确认"
                      : f.confirmation_status === "rejected"
                        ? "已拒绝"
                        : "待确认"}
                  </small>
                  {editingFactId === f.id ? (
                    <div className="space-y-2">
                      <textarea
                        aria-label="修改后的记忆"
                        rows={3}
                        maxLength={300}
                        value={factDraft}
                        onChange={(e) => setFactDraft(e.target.value)}
                      />
                      <small>
                        修改只更新你的记忆理解，原始记录和原文依据保持不变。
                      </small>
                      <div className="flex flex-wrap gap-4 text-sm">
                        <button
                          className="primary"
                          onClick={() => saveFactEdit(f)}
                        >
                          保存修改
                        </button>
                        <button
                          className="ghost"
                          onClick={() => setEditingFactId(null)}
                        >
                          取消
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div>{f.fact_content}</div>
                      <blockquote>原文依据：「{f.source_quote}」</blockquote>
                      <fieldset
                        disabled={!!edit || !!editingFactId}
                        className="flex gap-5 text-sm"
                      >
                        {f.confirmation_status !== "confirmed" && (
                          <button onClick={() => review(f, "confirmed")}>
                            确认
                          </button>
                        )}
                        <button onClick={() => beginFactEdit(f)}>修改</button>
                        {f.confirmation_status !== "rejected" && (
                          <button onClick={() => review(f, "rejected")}>
                            拒绝
                          </button>
                        )}
                      </fieldset>
                    </>
                  )}
                </div>
              ))}
              {data?.related?.length ? (
                <>
                  <h2>相同主题</h2>
                  <small>根据未拒绝的同名主题关联，可能包含待确认线索。</small>
                  {data.related.map((item) => (
                    <button
                      key={item.id}
                      className="row"
                      disabled={!!edit || !!editingFactId}
                      onClick={() => open(item.id)}
                    >
                      <time>{item.record_date}</time>
                      <span className="line-clamp-2">{item.content}</span>
                      <ChevronRight size={15} />
                    </button>
                  ))}
                </>
              ) : null}
            </>
          )}
        </fieldset>
      )}
    </dialog>
  );
}
