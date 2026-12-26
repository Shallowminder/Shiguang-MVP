import { useState, useRef, useEffect } from "react";
import { ArrowUp, ThumbsDown, ThumbsUp } from "lucide-react";
import { Source, Hit } from "./Memory";
import { api } from "./api";
import { withConsent } from "./consent";
type Answer = {
  id: string;
  message: string;
  sources: Hit[];
  interpretation: string;
  degraded: boolean;
  provider: string;
  failed?: boolean;
};
function Rating({ answer }: { answer: Answer }) {
  const [state, show] = useState("");
  const [sending, wait] = useState(false);
  async function rate(action: string) {
    if (sending) return;
    wait(true);
    try {
      await api("/feedback", {
        action,
        answer_id: answer.id,
        record_id: answer.sources[0].id,
      });
      show("已收到反馈");
    } catch {
      show("未能保存反馈");
    } finally {
      wait(false);
    }
  }
  return (
    <div className="flex items-center gap-4 mt-3">
      {state === "已收到反馈" ? (
        <small>{state}</small>
      ) : (
        <>
          {state && <small role="alert">{state}</small>}
          <button
            disabled={sending}
            aria-label="有帮助"
            onClick={() => rate("helpful")}
          >
            <ThumbsUp size={15} />
          </button>
          <button
            disabled={sending}
            aria-label="没有帮助"
            onClick={() => rate("unhelpful")}
          >
            <ThumbsDown size={15} />
          </button>
        </>
      )}
    </div>
  );
}
export function Chat({ open }: { open: (id: string, fid?: string) => void }) {
  const [history, add] = useState<{ q: string; answer: Answer }[]>([]),
    [query, write] = useState(""),
    [busy, wait] = useState(false),
    [err, error] = useState("");
  const thread = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const latest = thread.current?.lastElementChild;
    if (latest && thread.current)
      thread.current.scrollTop = (latest as HTMLElement).offsetTop;
  }, [history]);
  async function ask(q: string) {
    if (busy || !q.trim()) return;
    write(q);
    wait(true);
    error("");
    try {
      const answer = await withConsent(
        { operation: "answer", q },
        q,
        (token) => api<Answer>("/chat", { q }, undefined, undefined, token),
      );
      if (answer.failed) {
        error(answer.message);
        return;
      }
      add((old) => [...old, { q, answer }]);
      write("");
    } catch (e) {
      error((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <div className="page-title">
        <h1>记忆对话</h1>
        {history.length > 0 && (
          <button disabled={busy} onClick={() => add([])}>
            清空对话
          </button>
        )}
      </div>
      <p>每次提问都会独立查找依据。离开本页或修改记录后，对话会清空。</p>
      <div className="thread" ref={thread} aria-live="polite">
        {!history.length && !busy && (
          <div className="examples prompts">
            <small>试着问问过去的自己</small>
            {[
              "我最早是什么时候开始对 AI 感兴趣的？",
              "我对未来的看法发生过什么变化？",
              "最近有什么让我开心的事？",
            ].map((q) => (
              <button key={q} onClick={() => ask(q)}>
                {q}
              </button>
            ))}
          </div>
        )}

        {history.map(({ q, answer: a }) => (
          <section key={a.id} className="my-8 space-y-4">
            <div className="asked">
              <small>我</small>
              {q}
            </div>
            <small className="answer-by">拾光</small>
            <div className="text-base whitespace-pre-wrap">{a.message}</div>
            {a.degraded && <small>本次仅使用关键词检索。</small>}
            {!a.sources.length && (
              <div className="quiet">
                试着用记录里的具体人、事或词语再问一次。{" "}
                <button onClick={() => write(q)}>修改问题</button>
              </div>
            )}
            {a.sources.length > 0 && (
              <>
                {a.interpretation && (
                  <div className="fact">
                    <small>AI 解读 · 仅供参考</small>
                    <div className="whitespace-pre-wrap">
                      {a.interpretation}
                    </div>
                  </div>
                )}
                <details className="evidence" open>
                  <summary>查看依据 · {a.sources.length} 条引用</summary>
                  {a.sources.map((s) => (
                    <Source
                      key={`${s.id}:${s.source_type || "record"}:${s.fact_id || ""}`}
                      item={s}
                      open={open}
                    />
                  ))}
                </details>
                <Rating answer={a} />
              </>
            )}
          </section>
        ))}
      </div>
      <div className="chat-input">
        {" "}
        <form
          className="question-box"
          onSubmit={(e) => {
            e.preventDefault();
            ask(query);
          }}
        >
          <input
            maxLength={400}
            disabled={busy}
            aria-label="你的问题"
            value={query}
            onChange={(e) => write(e.target.value)}
            placeholder="想从哪一段经历聊起？"
          />
          <button
            className="primary shrink-0"
            aria-label="发送问题"
            disabled={busy || !query.trim()}
          >
            <ArrowUp size={21} />
          </button>
        </form>
        {busy && <p role="status">正在查找原文并核对依据…</p>}
        {err && (
          <p role="alert">
            {err}{" "}
            <button disabled={busy || !query.trim()} onClick={() => ask(query)}>
              重试
            </button>
          </p>
        )}
      </div>
    </>
  );
}
