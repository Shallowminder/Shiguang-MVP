import { useEffect, useRef, useState } from "react";
import { X, ChevronRight } from "lucide-react";
import { api, Entry } from "./api";
import { withConsent } from "./consent";
import {
  hasPendingProcessing,
  nextPollStep,
  POLL_BUDGET_MS,
  REQUEST_TIMEOUT_MS,
  RETRY_TIMEOUT_MS,
} from "./polling";

import { Inspector } from "./Inspector";
import { jumpToHeading } from "./markdown";
import { Editor, Rendered } from "./Editor";
import { Attachments } from "./Attachments";
import {
  type Extra,
  type FileItem,
  type Mark,
  useFiles,
  payload,
  forget,
  sources,
  kinds,
  dimensions,
} from "./entries";
import {
  labels,
  reviewFact,
  type Fact,
  evidence,
  provenance,
} from "./MemoryShelf";
const RETRY_TIMEOUT_WARNING =
  "重新处理请求超时，后台可能仍在处理，请勿重复提交。原文仍已保存；可关闭弹窗或点击「重新查看」查看状态。";

type DetailData = {
  record: Entry & Extra & { markdown?: string };
  marks: Mark[];
  attachments: FileItem[];
  facts: (Fact & { confidence: number })[];
  related?: Entry[];
};
export function Detail({
  heading,
  id,
  owner,
  focus,
  editFocus,
  close,
  changed,
  open,
}: {
  id: string;
  owner: string;
  heading?: number;
  focus?: string;
  editFocus?: boolean;
  close: () => void;
  changed: (removed: boolean) => void;
  open: (id: string) => void;
}) {
  const modal = useRef<HTMLDialogElement>(null),
    [data, set] = useState<DetailData>(),
    [err, error] = useState(""),
    [busy, wait] = useState(false);
  const [edit, draft] = useState<(Entry & Extra) | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const [uploading, onBusy] = useState(false);
  const [factKind, choose] = useState("");
  const urls = useFiles(owner, edit?.attachments || data?.attachments || []);
  const pending =
    data?.facts.filter((f) => f.confirmation_status === "pending") || [];
  const attachmentPending =
    data?.attachments?.some((f) => f.status === "pending") || false;
  const recordPending = data?.record.processing_status === "pending";
  const analyzing = hasPendingProcessing(data);
  const [stalled, setStalled] = useState(false);
  const poll = useRef({ startedAt: 0, attempt: 0, pausedAt: 0 });
  const abort = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const retryGuard = useRef(false);
  const retryTimedOut = useRef(false);
  const cacheKey = "shiguang.edit." + owner + "." + id;
  const [draftNote, showNote] = useState("");
  function beginEdit() {
    if (!data) return;
    const r = data.record;
    let current: Entry & Extra = {
      ...r,
      marks: data.marks?.filter((m) => ["module", "manual"].includes(m.source)),
      attachments: data.attachments || [],
    };
    showNote("");
    try {
      const stored = JSON.parse(sessionStorage.getItem(cacheKey) || "null");
      if (stored?.id === id && stored?.version === r.version) {
        current = { ...current, ...stored };
        showNote("已恢复本标签页内的编辑草稿，尚未提交。");
      } else if (stored) {
        showNote("记录版本已更新，未自动覆盖新内容。");
      }
    } catch {
      showNote("当前无法读取本机编辑草稿。");
    }
    draft(current);
  }
  function changeEdit(patch: Partial<Entry & Extra>) {
    if (!edit) return;
    const next = { ...edit, ...patch };
    draft(next);
    try {
      sessionStorage.setItem(cacheKey, JSON.stringify(next));
      showNote("编辑草稿仅在此标签页保留。");
      if (patch.attachments)
        forget(
          owner,
          edit.attachments?.filter(
            (f) => !patch.attachments?.some((x) => x.id === f.id),
          ),
        );
    } catch {
      showNote("无法暂存，请先复制内容再离开页面。");
    }
  }
  function discard() {
    try {
      sessionStorage.removeItem(cacheKey);
    } catch {
      /* Storage is unavailable. */
    }
    forget(owner, edit?.attachments);
  }
  function cancel() {
    discard();
    draft(null);
  }
  function saveEdit() {
    if (
      !edit ||
      uploading ||
      busy ||
      !edit.record_date ||
      (!edit.content.trim() && !edit.attachments?.length)
    )
      return;
    run(async () => {
      const extra = await payload(owner, edit);
      const files = edit.attachments || [];
      await withConsent(
        {
          operation: "analyze",
          attachment_ids: files.map((a) => a.id),
          attachment_kinds: files.map((a) => a.kind),
          has_content: !!edit.content.trim(),
        },
        edit.content + (files.length ? "\n\n[附件] " + files.map((a) => a.kind).join("、") : ""),
        (token) =>
          api(
            path,
            {
              content: edit.content,
              record_date: edit.record_date,
              version: edit.version,
              ...extra,
            },
            "PUT",
            undefined,
            token,
          ),
      );
      discard();
    });
  }
  function confirmAll() {
    if (
      !pending.length ||
      !confirm(
        "确认本条记录中全部 " + pending.length + " 条待确认线索，并加入标签？",
      )
    )
      return;
    run(() =>
      api(
        path + "/confirm",
        pending.map((f) => ({
          id: f.id,
          status: "confirmed",
          expected_content: f.fact_content,
        })),
      ),
    );
  }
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
  useEffect(() => {
    if (heading === undefined || !data || focused.current) return;
    focused.current = true;
    requestAnimationFrame(() => jumpToHeading(modal.current, heading));
  }, [data, heading]);
  function leave() {
    if (busy || uploading || retryGuard.current) return;
    if ((edit || editingFactId) && !confirm("放弃尚未保存的修改？")) return;
    if (edit) cancel();
    close();
  }
  async function load(timeoutMs = REQUEST_TIMEOUT_MS) {
    const seq = ++request.current;
    const controller = new AbortController();
    abort.current?.abort();
    abort.current = controller;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      const result = await api<DetailData>(
        path,
        undefined,
        "GET",
        controller.signal,
      );
      if (seq === request.current && alive.current) {
        set(result);
        const pendingAfter = hasPendingProcessing(result);
        if (!pendingAfter) {
          retryTimedOut.current = false;
          setStalled(false);
          error("");
        } else if (retryTimedOut.current) {
          error(RETRY_TIMEOUT_WARNING);
        } else error("");
      }
    } catch (e) {
      if (seq !== request.current || !alive.current) return;
      if (timedOut) {
        setStalled(true);
        if (retryTimedOut.current) error(RETRY_TIMEOUT_WARNING);
        else
          error(
            data
              ? "读取超时，原文仍已保存。可重新查看或重新处理。"
              : "读取超时，原文仍已保存。请点击「重新查看」重试。",
          );
      } else if (!retryTimedOut.current) {
        error((e as Error).message);
      }
    } finally {
      clearTimeout(timer);
      if (abort.current === controller) abort.current = null;
    }
  }
  function refreshView() {
    if (busy || uploading || edit || editingFactId || retryGuard.current) return;
    poll.current = { startedAt: Date.now(), attempt: 0, pausedAt: 0 };
    setStalled(false);
    load();
  }
  async function retryProcessing() {
    if (!data || busy || uploading || edit || editingFactId || retryGuard.current) return;
    if (
      !confirm(
        retryTimedOut.current
          ? "上次「重新处理」请求超时，后台可能仍在处理。再次提交可能重复调用模型并重复扣费，确认仍要继续？"
          : "重新处理会重新提取正文与附件信息，可能再次调用模型。确认继续？",
      )
    )
      return;
    retryTimedOut.current = false;
    retryGuard.current = true;
    request.current++;
    abort.current?.abort();
    abort.current = null;
    const controller = new AbortController();
    let timedOut = false;
    // Start the timeout only when the request is actually sent, not while the
    // consent dialog is open, so the existing 10s guard keeps its meaning.
    let timer: ReturnType<typeof setTimeout> | undefined;
    wait(true);
    error("");
    try {
      await withConsent(
        { operation: "reprocess", record_id: id },
        "本条记录正文与待处理附件",
        (token) => {
          timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, RETRY_TIMEOUT_MS);
          return api(path + "/retry", {}, "POST", controller.signal, token);
        },
      );
      if (!alive.current) return;
      poll.current = { startedAt: Date.now(), attempt: 0, pausedAt: 0 };
      setStalled(false);
      changed(false);
      await load();
    } catch (e) {
      if (!alive.current) return;
      if (timedOut) {
        retryTimedOut.current = true;
        error(RETRY_TIMEOUT_WARNING);
      } else error((e as Error).message);
    } finally {
      clearTimeout(timer);
      if (alive.current) {
        wait(false);
        retryGuard.current = false;
      }
    }
  }
  useEffect(() => {
    alive.current = true;
    modal.current?.showModal();
    poll.current = { startedAt: Date.now(), attempt: 0, pausedAt: 0 };
    setStalled(false);
    load();
  }, [id]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      abort.current?.abort();
    };
  }, []);
  useEffect(() => {
    const paused = busy || !!edit || !!editingFactId;
    if (paused) {
      if (!poll.current.pausedAt) poll.current.pausedAt = Date.now();
      return;
    }
    if (poll.current.pausedAt) {
      poll.current.startedAt += Date.now() - poll.current.pausedAt;
      poll.current.pausedAt = 0;
    }
    if (stalled || !analyzing) return;
    const step = nextPollStep(
      Date.now() - poll.current.startedAt,
      poll.current.attempt,
    );
    if (!step) {
      setStalled(true);
      return;
    }
    const i = setTimeout(() => {
      const remaining = POLL_BUDGET_MS - (Date.now() - poll.current.startedAt);
      if (remaining <= 0) {
        setStalled(true);
        return;
      }
      poll.current.attempt += 1;
      load(Math.min(step.timeout, remaining));
    }, step.delay);
    return () => clearTimeout(i);
  }, [data, busy, edit, editingFactId, analyzing, stalled]);
  async function run(fn: () => Promise<unknown>, remove = false) {
    request.current++;
    wait(true);
    error("");
    try {
      await fn();
      draft(null);
      setEditingFactId(null);
      changed(remove);
      if (remove) {
        discard();
        close();
      } else await load();
      return true;
    } catch (e) {
      error((e as Error).message);
      return false;
    } finally {
      wait(false);
    }
  }
  function review(f: Fact, status: string) {
    run(() => reviewFact(id, f, status));
  }
  function beginFactEdit(f: Fact) {
    setEditingFactId(f.id);
    choose(f.fact_type);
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
    run(() =>
      reviewFact(
        id,
        f,
        "confirmed",
        content,
        factKind !== f.fact_type ? factKind : undefined,
      ),
    );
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
      {r && data && !edit && (
        <Inspector
          value={{
            ...r,
            content: r.markdown ? r.content : "",
            marks: data.marks,
            attachments: data.attachments,
          }}
          onJump={(i) => jumpToHeading(modal.current, i)}
          context={
            <button
              className="panel-link"
              disabled={busy || !!editingFactId}
              onClick={beginEdit}
            >
              编辑记录属性
            </button>
          }
        />
      )}
      <div className="detail-scroll">
        <div className="detail-document">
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
                <button onClick={refreshView}>重新查看</button>
              )}
            </p>
          )}
          {r && (
            <fieldset disabled={busy} className="space-y-4 pt-4">
              {edit ? (
                <>
                  <input
                    aria-label="修改记录日期"
                    type="date"
                    value={edit.record_date}
                    onChange={(e) =>
                      changeEdit({ record_date: e.target.value })
                    }
                  />
                  <Editor
                    value={edit}
                    owner={owner}
                    urls={urls}
                    area={area}
                    onBusy={onBusy}
                    save={saveEdit}
                    update={changeEdit}
                  />
                  {draftNote && <small role="status">{draftNote}</small>}
                  <p>
                    修改原文或日期会重新提取正文并清除旧正文审核。修改转写会清除该录音的旧识别，原始录音保持不变。
                  </p>
                  <button
                    className="primary"
                    disabled={
                      uploading ||
                      !edit.record_date ||
                      (!edit.content.trim() && !edit.attachments?.length)
                    }
                    onClick={saveEdit}
                  >
                    保存修改
                  </button>
                  <button
                    disabled={uploading}
                    className="ghost"
                    onClick={cancel}
                  >
                    取消
                  </button>
                </>
              ) : (
                <>
                  {r.event_start && (
                    <p>
                      事件时间 · {r.event_start.replace("T", " ").slice(0, 16)}{" "}
                      {r.event_end &&
                        " 至 " + r.event_end.replace("T", " ").slice(0, 16)}
                    </p>
                  )}
                  <article className="text-base">
                    {r.markdown ? (
                      <Rendered text={r.content} urls={urls} />
                    ) : (
                      <div className="whitespace-pre-wrap">{r.content}</div>
                    )}
                  </article>
                  <Attachments items={data?.attachments || []} urls={urls} />
                  <div className="tokens record-marks">
                    {[...new Set(data?.marks?.map((m) => m.id))].map((tid) => {
                      const entries = data!.marks.filter((m) => m.id === tid),
                        tag = entries[0];
                      return (
                        <a href={"/records?tag=" + tid} key={tid}>
                          {dimensions[tag.kind]} · {tag.name}{" "}
                          {entries.find((m) => m.note)?.note}
                          <small>
                            {[
                              ...new Set(entries.map((m) => sources[m.source])),
                            ].join("、")}
                          </small>
                        </a>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap gap-4 text-sm">
                    <button disabled={!!editingFactId} onClick={beginEdit}>
                      编辑原文
                    </button>
                    <button
                      className="danger"
                      disabled={!!editingFactId}
                      onClick={() =>
                        confirm("永久删除原文、提取信息和向量？") &&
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
                    <div className="flex gap-3">
                      <button
                        className="link"
                        disabled={uploading || !!edit || !!editingFactId}
                        onClick={refreshView}
                      >
                        重新查看
                      </button>
                      <button
                        className="link"
                        disabled={uploading || !!edit || !!editingFactId}
                        onClick={retryProcessing}
                      >
                        重新处理
                      </button>
                    </div>
                  </div>
                  <p>
                    {stalled
                      ? attachmentPending && !recordPending
                        ? "原文已保存，附件整理超时，可点击「重新处理」重试。"
                        : "原文已保存，整理超时，可点击「重新处理」重试。"
                      : recordPending
                        ? "原文已保存，正在整理…"
                        : attachmentPending
                          ? "原文已保存，附件正在识别…"
                          : (
                              {
                                pending: "原文已保存，正在整理…",
                                failed: "信息提取失败，原文已保存，可重新处理。",
                                partial:
                                  "向量生成失败，可按关键词检索或重新处理。",
                                ready: "请核对以下理解，你可以随时修正。",
                              } as Record<string, string>
                            )[r.processing_status]}
                  </p>
                  {pending.length > 1 && (
                    <button disabled={!!editingFactId} onClick={confirmAll}>
                      批量确认（{pending.length}）
                    </button>
                  )}
                  {data?.facts.map((f) => (
                    <div
                      key={f.id}
                      id={"fact-" + f.id}
                      data-state={f.confirmation_status}
                      className={
                        "fact space-y-2" +
                        (focus === f.id ? " selected-fact" : "")
                      }
                    >
                      <small>
                        {labels[f.fact_type] || "记忆"} · {provenance(f)} ·
                        {f.confirmation_status === "confirmed"
                          ? f.user_corrected
                            ? "你已修正"
                            : "已确认"
                          : f.confirmation_status === "rejected"
                            ? "已拒绝"
                            : f.confirmation_status === "ignored"
                              ? "已忽略"
                              : "待确认"}
                      </small>
                      {editingFactId === f.id ? (
                        <div className="space-y-2">
                          <select
                            aria-label="修正类别"
                            value={factKind}
                            onChange={(e) => choose(e.target.value)}
                          >
                            {Object.entries(labels)
                              .filter(
                                ([k]) =>
                                  k === f.fact_type ||
                                  kinds.some((x) => x === k),
                              )
                              .map(([k, n]) => (
                                <option value={k} key={k}>
                                  {n}
                                </option>
                              ))}
                          </select>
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
                          <blockquote>
                            {evidence(f)}：「{f.source_quote}」
                          </blockquote>
                          {f.media_id && (
                            <button
                              onClick={() =>
                                document
                                  .getElementById("media-" + f.media_id)
                                  ?.scrollIntoView({ block: "center" })
                              }
                            >
                              定位原附件
                            </button>
                          )}
                          <fieldset
                            disabled={!!edit || !!editingFactId}
                            className="flex gap-5 text-sm"
                          >
                            {f.confirmation_status !== "confirmed" && (
                              <button onClick={() => review(f, "confirmed")}>
                                确认
                              </button>
                            )}
                            <button onClick={() => beginFactEdit(f)}>
                              修改
                            </button>
                            {f.confirmation_status === "pending" && (
                              <button onClick={() => review(f, "ignored")}>
                                忽略
                              </button>
                            )}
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
                      <small>
                        根据待确认或已确认的同名主题关联，可能包含待确认线索。
                      </small>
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
        </div>
      </div>
    </dialog>
  );
}
