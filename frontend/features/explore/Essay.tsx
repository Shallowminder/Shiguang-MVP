"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ApiError, api } from "../../app/api";
import { md } from "../../lib/time";
import type { Discovery } from "../../lib/types";
import { Button, EmptyState, Loading, useToast } from "../../ui";
import { Understanding } from "../ai/Understanding";
import { nodeHref, type Shared } from "../ai/types";
import { Deeper } from "./Deeper";
import { basisLines } from "./Discover";
import type { Materials } from "./types";
import { selectionKey, type ExploreState } from "./url";
import styles from "./Explore.module.css";

const ROMAN = ["Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ"];

/** Finds which selected nodes no longer exist (one missing node makes the whole request 404). */
async function missingNodes(ids: string[]) {
  const checks = await Promise.all(
    ids.map((n) =>
      api("/explore/materials", { nodes: [n] }).then(
        () => null,
        (e: ApiError) => (e.status === 404 ? n : null),
      ),
    ),
  );
  return checks.filter((x): x is string => !!x);
}

/** The four-layer reading of a selection: 原文, 它们的联系, 值得想的, 更深一步. */
export function Essay({ s, go }: { s: ExploreState; go: (n: Partial<ExploreState>, push?: boolean) => void }) {
  const toast = useToast();
  const [m, setM] = useState<Materials | null>(null);
  const [error, setError] = useState("");
  const [n, reload] = useState(0);
  const [editQ, setEditQ] = useState(false);
  const [qDraft, setQDraft] = useState(s.q);
  const [answering, setAnswering] = useState<number | null>(null);
  const key = s.ids.join(",") + "|" + s.q;

  useEffect(() => {
    const ctl = new AbortController();
    setError("");
    api<Materials>("/explore/materials", { nodes: s.ids, question: s.q }, "POST", ctl.signal)
      .then(setM)
      .catch(async (e: ApiError) => {
        if (ctl.signal.aborted) return;
        if (e.status === 404) {
          const gone = await missingNodes(s.ids);
          if (gone.length) {
            toast({ text: `有 ${gone.length} 段已经不存在，已从选择中去掉` });
            go({ ids: s.ids.filter((x) => !gone.includes(x)), pick: s.ids.length === gone.length });
            return;
          }
        }
        setError(e.message);
      });
    return () => ctl.abort();
  }, [key, n]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error)
    return (
      <div className="spread">
        <div />
        <EmptyState icon="info" title="暂时打不开这几段" action={<Button size="s" onClick={() => reload((x) => x + 1)}>重试</Button>}>
          {error}
        </EmptyState>
      </div>
    );
  if (!m)
    return (
      <div className="spread">
        <div />
        <Loading />
      </div>
    );

  const byNode = Object.fromEntries(m.items.map((x) => [x.node, x]));
  const records = m.items.filter((x) => x.kind === "record").length;
  const ideas = m.items.length - records;
  const single = m.items.length === 1;
  const isolated = new Set(m.isolated);
  const dates = (nodes: string[]) => nodes.map((x) => (byNode[x] ? md(byNode[x].date) : "")).filter(Boolean).join(" · ");
  const asked = m.questions.filter((q) => q.node === null);
  const quoted = m.questions.filter((q) => q.node !== null);
  const counts = [records && `${records} 篇日记`, ideas && `${ideas} 个点子`].filter(Boolean).join("、");

  function saveQ() {
    go({ q: qDraft.trim() });
    setEditQ(false);
  }

  return (
    <div className={styles.essay}>
      <div className={`spread ${styles.sec}`}>
        <div className={styles.mark}>你的问题</div>
        <div>
          {editQ ? (
            <div>
              <label className="sr-only" htmlFor="essay-q">
                你的问题
              </label>
              <textarea id="essay-q" className={styles.qArea} rows={2} maxLength={400} value={qDraft} autoFocus onChange={(e) => setQDraft(e.target.value)} placeholder="写下你想通过这几段弄明白的事" />
              <div className={styles.trayActions}>
                <Button size="s" variant="secondary" onClick={saveQ}>
                  用这个问题
                </Button>
                <Button size="s" variant="quiet" onClick={() => setEditQ(false)}>
                  取消
                </Button>
              </div>
            </div>
          ) : (
            <h2 className={s.q ? styles.question : styles.questionEmpty}>{s.q || "还没有写下问题，先把它们放在一起读"}</h2>
          )}
          <p className={`hint num ${styles.sub}`}>
            你选了 {m.items.length} 段（{counts}）
            {m.span && m.items.length > 1 ? `，${md(m.span.first)}至${md(m.span.last)}` : ""}。{m.more ? "超过 40 段，只显示最早的 40 段。" : ""}
          </p>
          <div className={styles.subActions}>
            {!editQ && (
              <Button size="s" variant="quiet" icon="pen" onClick={() => (setQDraft(s.q), setEditQ(true))}>
                {s.q ? "改问题" : "写下问题"}
              </Button>
            )}
            <Button size="s" variant="quiet" icon="list" onClick={() => go({ pick: true }, true)}>
              改选择
            </Button>
          </div>
        </div>
      </div>

      <div className={`spread ${styles.sec}`} id="layer-1">
        <div className={styles.mark}>
          <b>{ROMAN[0]}</b>原文
        </div>
        <div>
          {m.items.map((x) => (
            <blockquote key={x.node} className={`${styles.pull} ${isolated.has(x.node) ? styles.weak : ""}`} data-node={x.node}>
              <p>{x.content}</p>
              <footer className="num">
                {md(x.date)} · {x.kind === "idea" ? "点子" : "日记"}
                {x.tags.length ? " · " + x.tags.map((t) => "#" + t).join(" ") : ""} ·{" "}
                <Link href={nodeHref(x.node)} className={styles.inlineLink}>
                  打开
                </Link>
                {isolated.has(x.node) && <span className={styles.weakNote}>　—— 与其他几段没有找到明确的联系</span>}
              </footer>
            </blockquote>
          ))}
        </div>
      </div>

      <div className={`spread ${styles.sec}`}>
        <div className={styles.mark}>
          <b>{ROMAN[1]}</b>它们的联系
        </div>
        <div>{single ? <Neighbours node={m.items[0].node} onAdd={(node) => go({ ids: [...s.ids, node] })} /> : <Links m={m} dates={dates} />}</div>
      </div>

      <div className={`spread ${styles.sec}`}>
        <div className={styles.mark}>
          <b>{ROMAN[2]}</b>值得想的
        </div>
        <div>
          {!m.questions.length ? (
            <p className={styles.plain}>
              这几段里没有写成问句的话，你也还没有写下问题。这里不替你出题。
              <Button size="s" variant="quiet" icon="pen" onClick={() => (setQDraft(s.q), setEditQ(true))}>
                写下问题
              </Button>
            </p>
          ) : (
            <ul className={styles.asks}>
              {[...asked, ...quoted].map((q, i) => {
                const from = q.node ? byNode[q.node] : null;
                return (
                  <li key={i}>
                    <p className={styles.ask}>“{q.text}”</p>
                    <p className="hint num">
                      {from ? (
                        <>
                          原文里的问句 · {md(from.date)} {from.kind === "idea" ? "点子" : "日记"} ·{" "}
                          <Link href={nodeHref(from.node)} className={styles.inlineLink}>
                            打开
                          </Link>
                        </>
                      ) : (
                        "你写下的问题"
                      )}
                      {answering !== i && (
                        <Button size="s" variant="quiet" icon="pen" className={styles.answerBtn} onClick={() => setAnswering(i)}>
                          写下我的理解
                        </Button>
                      )}
                    </p>
                    {answering === i && (
                      <Understanding
                        topic={"q." + selectionKey(s.ids, q.text)}
                        prefix={"“" + q.text + "”"}
                        source="explore"
                        sources={from && from.kind === "record" ? [{ record_id: from.id, quote: q.text }] : []}
                        ideaLinks={from && from.kind === "idea" ? [from.node] : []}
                        autoFocus
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="hint">这里只放你写下的问题和原文里的问句。</p>
        </div>
      </div>

      <div className={`spread ${styles.sec}`}>
        <div className={styles.mark}>
          <b>{ROMAN[3]}</b>更深一步
        </div>
        <Deeper ids={s.ids} q={s.q} items={m.items} />
      </div>
    </div>
  );
}

function Links({ m, dates }: { m: Materials; dates: (nodes: string[]) => string }) {
  const rows: { k: string; v: string; nodes: string[] }[] = [
    ...m.common.tags.map((t: Shared) => ({ k: "共同标签", v: "#" + t.text, nodes: t.nodes })),
    ...m.common.terms.map((t: Shared) => ({ k: "原文都写到", v: `“${t.text}”`, nodes: t.nodes })),
    ...m.common.memories.map((t: Shared) => ({ k: "你认可的认识", v: `“${t.text}”`, nodes: t.nodes })),
  ];
  if (!rows.length) return <p className={styles.plain}>暂时没有发现足够明确的联系。</p>;
  return (
    <>
      <ul className={styles.basisList}>
        {rows.map((r) => (
          <li key={r.k + r.v}>
            <span>
              {r.k}：{r.v}
            </span>
            <span className={`${styles.meta} num`}>
              {r.nodes.length} 段 · {dates(r.nodes)}
            </span>
          </li>
        ))}
      </ul>
      <p className="hint">以上只来自你写下的文字、标签和认可过的认识，不包含推测。</p>
    </>
  );
}

/** With one entry chosen there is nothing to compare yet: offer what discovery found for it. */
function Neighbours({ node, onAdd }: { node: string; onAdd: (node: string) => void }) {
  const [d, setD] = useState<Discovery | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const ctl = new AbortController();
    api<Discovery>("/explore/discover", { node, limit: 5 }, "POST", ctl.signal)
      .then(setD)
      .catch((e) => !ctl.signal.aborted && setError(e.message));
    return () => ctl.abort();
  }, [node]);
  if (error) return <p className="hint" role="alert">{error}</p>;
  if (!d) return <Loading />;
  return (
    <>
      <p className={styles.plain}>只选了一段，还没有可以比较的。{d.items.length ? "系统找到这些和它有依据的内容，可以加进来一起看：" : "系统也没有找到和它有明确依据的内容，可以去“改选择”自己挑几段。"}</p>
      <ul className={styles.basisList}>
        {d.items.map(({ b, evidence }) => (
          <li key={b.node} className={styles.neighbour}>
            <span className={styles.sideText}>{b.excerpt}</span>
            <span className={`${styles.meta} num`}>
              {md(b.date)} · {b.kind === "idea" ? "点子" : "日记"} · {basisLines(evidence).join(" · ")}
            </span>
            <Button size="s" variant="quiet" icon="plus" onClick={() => onAdd(b.node)}>
              加进来
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}
