import { useEffect, useRef, useState } from "react";
import { X, ChevronRight } from "lucide-react";
import { api, Entry } from "./api";

const labels: Record<string, string> = {
  event: "事件",
  person: "人物",
  emotion: "情绪",
  activity: "活动",
  topic: "主题",
  goal: "目标",
  time: "时间",
  location: "地点",
  preference: "偏好",
};
type Fact = {
  id: string;
  provider: string;
  fact_type: string;
  fact_content: string;
  source_quote: string;
  confidence: number;
  confirmation_status: string;
  user_corrected?: boolean;
};
type DetailData = { record: Entry; facts: Fact[]; related?: Entry[] };
export function Detail({
  id,
  close,
  changed,
  open,
}: {
  id: string;
  close: () => void;
  changed: () => void;
  open: (id: string) => void;
}) {
  const modal = useRef<HTMLDialogElement>(null),
    [data, set] = useState<DetailData>(),
    [err, error] = useState(""),
    [busy, wait] = useState(false);
  const [edit, draft] = useState<Entry | null>(null);
  const [editingFactId, setEditingFactId] = useState<string | null>(null);
  const [factDraft, setFactDraft] = useState("");
  const path = "/records/" + id;
  async function load() {
    set(await api(path));
  }
  useEffect(() => {
    modal.current?.showModal();
    load().catch((e) => error(e.message));
  }, [id]);
  useEffect(() => {
    if (data?.record.processing_status === "pending") {
      const i = setTimeout(() => load().catch((e) => error(e.message)), 1600);
      return () => clearTimeout(i);
    }
  }, [data]);
  async function run(fn: () => Promise<unknown>, remove = false) {
    wait(true);
    error("");
    try {
      await fn();
      draft(null);
      setEditingFactId(null);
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
    run(() => api(path + "/facts/" + f.id, { status }, "PATCH"));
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
    run(() =>
      api(path + "/facts/" + f.id, { status: "confirmed", content }, "PATCH"),
    );
  }
  const r = data?.record;
  return (
    <dialog ref={modal} onCancel={close}>
      <div className="headline">
        <h2>{r?.record_date || "打开记录"}</h2>
        <button aria-label="关闭" onClick={close}>
          <X />
        </button>
      </div>
      {err && <p role="alert">{err}</p>}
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
              <div className="flex gap-4 text-sm">
                <button onClick={() => draft(r)}>编辑原文</button>
                <button
                  className="danger"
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
                <button
                  className="link"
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
                <div key={f.id} className="fact space-y-2">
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
                      <small>修改只更新你的记忆理解，原始记录和原文依据保持不变。</small>
                      <div className="flex gap-4 text-sm">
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
                      <div className="flex gap-5 text-sm">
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
                      </div>
                    </>
                  )}
                </div>
              ))}
              {data?.related?.length ? (
                <>
                  <h2>相同主题</h2>
                  {data.related.map((item) => (
                    <button
                      key={item.id}
                      className="row"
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
