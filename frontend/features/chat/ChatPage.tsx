"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ApiError, api } from "../../app/api";
import { localZone, md } from "../../lib/time";
import { useSession } from "../../shell/session";
import { Button, useToast } from "../../ui";
import { SendPreview, SentList } from "../ai/SendPreview";
import { Understanding } from "../ai/Understanding";
import type { ChatAnswer, ChatSource, Preview } from "../ai/types";
import { PRIVACY_TEXT } from "../settings/Settings";
import { newId } from "../write/drafts";
import styles from "./Chat.module.css";

type Turn = {
  id: string;
  q: string;
  phase: "preview" | "confirm" | "running" | "done" | "error";
  preview?: Preview;
  answer?: ChatAnswer;
  error?: string;
};

const turnsKey = (owner: string) => `shiguang.chat.${owner}`;
const ackKey = (owner: string) => `shiguang.chat.ack.${owner}`;
const STALE = ["资料已变化", "资料在生成期间有变化"];
const FAILED = "这次没有得到回答，原始记录不受影响。点“重试”会再发送一次这个问题和相关片段。";

/** /chat: ask in your own words; answers show the originals first, then a labelled AI reading. */
export function ChatPage() {
  const { me, provider } = useSession();
  const toast = useToast();
  const params = useSearchParams();
  const ai = provider !== "mock";
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [ack, setAck] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [examples, setExamples] = useState<string[]>([]);
  const busy = useRef(false);
  const [sending, setSending] = useState(false);
  const loaded = useRef(false);

  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(turnsKey(me.id)) || "[]") as Turn[];
      // A turn interrupted by refresh was never answered; it is shown as such, never re-sent automatically.
      setTurns(saved.map((t) => (t.phase === "done" || t.phase === "error" ? t : { ...t, phase: "error", error: "刷新时这个问题还没有回答，没有结果。可以重新提问。" })));
      setAck(localStorage.getItem(ackKey(me.id)) === "1");
    } catch {
      // Storage unavailable: start empty.
    }
    loaded.current = true;
    const ask = params.get("ask");
    if (ask) setText(ask.slice(0, 400));
  }, [me.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!loaded.current) return;
    try {
      sessionStorage.setItem(turnsKey(me.id), JSON.stringify(turns.filter((t) => t.phase !== "confirm" || t.preview)));
    } catch {
      // The conversation is still on screen.
    }
  }, [turns, me.id]);

  // Example questions come from the user's own tags; with none, one neutral question.
  useEffect(() => {
    api<{ name: string; count: number }[]>("/tags")
      .then((tags) => {
        const top = tags.filter((t) => t.count > 1).slice(0, 3);
        setExamples(top.length ? top.map((t) => `关于“${t.name}”，我都写过什么？`) : ["最近我写得最多的是什么？"]);
      })
      .catch(() => setExamples([]));
  }, []);

  const update = (id: string, patch: Partial<Turn>) => setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  const body = (q: string) => ({ task: "chat", question: q, timezone: localZone() });

  async function run(id: string, q: string, p: Preview) {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    update(id, { phase: "running", preview: p, error: undefined });
    try {
      const a = await api<ChatAnswer>("/ai/run", { ...body(q), key: p.key });
      update(id, a.failed ? { phase: "error", error: FAILED } : { phase: "done", answer: a });
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 409 && STALE.some((s) => err.message.includes(s))) {
        busy.current = false;
        setSending(false);
        return prepare(id, q, true);
      }
      update(id, { phase: "error", error: err.status === 502 ? FAILED : err.message });
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  /** Looks up what would be sent (local, free), then asks the first time, or sends when already explained. */
  async function prepare(id: string, q: string, changed = false) {
    update(id, { phase: "preview", error: undefined });
    try {
      const p = await api<Preview>("/ai/preview", body(q));
      if (!p.materials.length) return update(id, { phase: "done", preview: p, answer: { id: "", message: "", interpretation: "", sources: [] } });
      if (ai && (!ack || changed)) return update(id, { phase: "confirm", preview: p, error: changed ? "原文在这之间有了变化，下面是更新后的内容，请再确认一次。" : undefined });
      await run(id, q, p);
    } catch (e) {
      update(id, { phase: "error", error: (e as Error).message });
    }
  }

  function ask(q = text) {
    const question = q.trim();
    if (!question || busy.current || sending) return;
    const id = newId();
    setTurns((ts) => [...ts, { id, q: question, phase: "preview" }]);
    setText("");
    prepare(id, question);
  }

  function confirm(t: Turn) {
    if (!t.preview) return;
    setAck(true);
    localStorage.setItem(ackKey(me.id), "1");
    run(t.id, t.q, t.preview);
  }

  function clear() {
    const old = turns;
    setTurns([]);
    toast({ text: "对话已清空", action: { label: "撤销", onClick: () => setTurns(old) } });
  }

  return (
    <section className="leaf">
      <div className={`spread ${styles.head}`}>
        <h1 className={styles.title}>记忆对话</h1>
        <div>
          <p className={styles.lede}>用自己的话问，用自己的原文回答。先给原文，再给标明“AI 推测”的解读；找不到原文就直说。</p>
          <p className={`hint ${styles.keep}`}>
            对话只留在这个浏览器标签页：刷新后还在，关闭标签页就清空，不保存到你的账号。存进点子库的内容会一直保留。
            {turns.length > 0 && (
              <Button size="s" variant="quiet" icon="trash" onClick={clear} className={styles.clear}>
                清空对话
              </Button>
            )}
          </p>
        </div>
      </div>

      <div className={styles.turns}>
        {turns.map((t) => (
          <div key={t.id} className={`spread ${styles.turn}`} data-turn={t.phase}>
            <div className={styles.mark}>你问</div>
            <div>
              <p className={styles.q}>{t.q}</p>
              {t.phase === "preview" && <p className="hint">正在找相关的原文…</p>}
              {t.phase === "confirm" && t.preview && (
                <>
                  {t.error && <p className={styles.note}>{t.error}</p>}
                  {!t.error && <p className={styles.note}>第一次提问，先说明一次：回答这个问题需要把下面的内容发送给 DeepSeek。确认后，之后的提问不再每次打断，但随时可以查看发送了什么。</p>}
                  <SendPreview
                    preview={t.preview}
                    error={null}
                    running={false}
                    onConfirm={() => confirm(t)}
                    onCancel={() => update(t.id, { phase: "error", error: "已取消，没有发送。" })}
                    onRepreview={() => prepare(t.id, t.q)}
                  />
                </>
              )}
              {t.phase === "running" && <p className="hint">正在回答…</p>}
              {t.phase === "error" && (
                <p className={styles.err} role="alert">
                  {t.error}{" "}
                  <Button size="s" variant="quiet" onClick={() => prepare(t.id, t.q)} disabled={sending}>
                    {t.error === FAILED ? "重试" : "重新提问"}
                  </Button>
                </p>
              )}
              {t.phase === "done" && t.answer && <Answer t={t} ai={ai} />}
            </div>
          </div>
        ))}
      </div>

      <div className={`spread ${styles.composer}`}>
        <div className={styles.mark}>{turns.length ? "接着问" : "问"}</div>
        <div>
          <label htmlFor="chat-q" className="sr-only">
            你的问题
          </label>
          <textarea
            id="chat-q"
            className={styles.area}
            rows={2}
            maxLength={400}
            value={text}
            placeholder="用自己的话问，比如：我上次觉得轻松是什么时候？"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) ask();
            }}
          />
          <div className={styles.row}>
            {text.trim() && (
              <Button variant="primary" onClick={() => ask()} loading={sending}>
                提 问
              </Button>
            )}
            {ai ? (
              <button type="button" className={styles.privacyToggle} aria-expanded={showPrivacy} onClick={() => setShowPrivacy((v) => !v)}>
                {ack ? "提问会发送问题和找到的相关片段 · 查看说明" : "第一次提问前会先列出要发送的内容"}
              </button>
            ) : (
              <span className="hint">AI 解读未启用：这里只列出和问题逐字相关的原文，不做推测。</span>
            )}
          </div>
          {showPrivacy && ai && (
            <p className={styles.privacy} data-privacy>
              {PRIVACY_TEXT} 每次回答下面都可以展开查看实际发送的片段。同样的问题和原文再问一次，会直接用上次的结果，不再发送。
            </p>
          )}
          {!turns.length && examples.length > 0 && (
            <div className={styles.examples}>
              <span className="hint">可以这样问：</span>
              {examples.map((x) => (
                <button key={x} type="button" className={styles.example} onClick={() => setText(x)}>
                  {x}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function Answer({ t, ai }: { t: Turn; ai: boolean }) {
  const a = t.answer!;
  const toast = useToast();
  const [showSent, setShowSent] = useState(false);
  const [savedQuotes, setSavedQuotes] = useState<Record<number, string>>({});
  const p = t.preview;

  async function keep(s: ChatSource, i: number) {
    const quote = s.source_type === "fact" ? s.source_quote || "" : s.quote;
    try {
      const idea = await api<{ id: string }>("/ideas", { content: s.quote, source: "excerpt", sources: quote ? [{ record_id: s.id, quote }] : [], client_id: newId() });
      setSavedQuotes((x) => ({ ...x, [i]: idea.id }));
      toast({ text: "已存入点子库" });
    } catch (e) {
      toast({ text: (e as Error).message, tone: "error" });
    }
  }

  if (!a.sources.length)
    return (
      <div className={styles.answer}>
        <p className={styles.none}>{p && !p.materials.length ? "没有找到和这个问题相关的原文，所以没有发送，也不做推测。" : "找到的原文不足以回答这个问题，所以不做推测。"}</p>
        <p className="hint">换个说法，或用写过的词来问，可能更容易找到。</p>
      </div>
    );
  return (
    <div className={styles.answer}>
      <p className={styles.blockHead}>
        <span className={styles.tagOwn}>原文依据</span>
        <span className="hint">你写过的话，逐字核对过</span>
      </p>
      <ul className={styles.sources}>
        {a.sources.map((s, i) => (
          <li key={i}>
            <p className={styles.quote}>“{s.quote}”</p>
            <p className={`hint num ${styles.srcMeta}`}>
              {md(s.record_date)} · {s.source_type === "fact" ? "你认可的认识" : "日记"} ·{" "}
              <Link href={`/records/${s.id}`} className={styles.link}>
                打开原文
              </Link>
              {savedQuotes[i] ? (
                <Link href={`/ideas/${savedQuotes[i]}`} className={styles.link}>
                  已存入点子库
                </Link>
              ) : (
                <Button size="s" variant="quiet" icon="quote" onClick={() => keep(s, i)}>
                  存入点子库
                </Button>
              )}
            </p>
          </li>
        ))}
      </ul>
      {a.interpretation ? (
        <>
          <p className={styles.blockHead}>
            <span className={styles.tagAi}>AI 推测</span>
            <span className="hint">根据上面的原文做的解读，不一定对</span>
          </p>
          <p className={styles.reading}>{a.interpretation}</p>
        </>
      ) : ai ? (
        <p className="hint">{a.message && !a.message.includes("相关的记录") ? a.message : "这次没有给出解读，只有原文。"}</p>
      ) : null}
      {a.reused && <p className="hint">同样的问题和原文之前问过，这是上次的回答，没有再次发送。</p>}
      {ai && p && (
        <>
          <button type="button" className={styles.privacyToggle} aria-expanded={showSent} onClick={() => setShowSent((v) => !v)}>
            {a.reused ? "这次没有发送" : `发送了 ${p.materials.length} 段`} · {showSent ? "收起" : "查看内容"}
          </button>
          {showSent && (
            <div className={styles.sentBox}>
              <SentList preview={p} />
            </div>
          )}
        </>
      )}
      <Understanding topic={"chat." + t.id} label="我的想法" placeholder="读完这些原文，你自己怎么想？可以存进点子库。" prefix={"“" + t.q + "”"} source="manual" sources={a.sources.filter((s) => s.source_type === "record").map((s) => ({ record_id: s.id, quote: s.quote }))} />
    </div>
  );
}
