"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../../app/api";
import { localZone, md } from "../../lib/time";
import { useSession } from "../../shell/session";
import { Button, useToast } from "../../ui";
import { SendPreview } from "../ai/SendPreview";
import { Understanding, type Source } from "../ai/Understanding";
import { nodeHref, type Cite, type Preview, type Reflection } from "../ai/types";
import { useAiFlow } from "../ai/useAiFlow";
import type { Material } from "./types";
import { selectionKey } from "./url";
import styles from "./Explore.module.css";

type Task = "explore" | "distill";
type Kept = { task: Task; key: string; result: Reflection };
const TASK_NAME: Record<Task, string> = { explore: "深入探索", distill: "想法蒸馏" };

const store = (owner: string, sel: string) => `shiguang.deeper.${owner}.${sel}`;
function readKept(k: string): Kept | null {
  try {
    return JSON.parse(sessionStorage.getItem(k) || "null");
  } catch {
    return null;
  }
}

/** Layer Ⅳ: AI only when the user asks, after seeing exactly what is sent. */
export function Deeper({ ids, q, items }: { ids: string[]; q: string; items: Material[] }) {
  const { me, provider } = useSession();
  const toast = useToast();
  const sel = selectionKey(ids, q);
  const k = store(me.id, sel);
  const [task, setTask] = useState<Task>("distill");
  const body = useMemo(() => ({ task, nodes: ids, question: q, timezone: localZone() }), [task, ids, q]);
  const flow = useAiFlow<Reflection>(body);
  const [kept, setKept] = useState<Kept | null>(null);
  const [stale, setStale] = useState(false);
  const [inject, setInject] = useState<{ text: string; n: number } | null>(null);

  // A result from earlier in this tab: show it, and check (locally, nothing is sent) whether the originals changed since.
  useEffect(() => {
    const old = readKept(k);
    setKept(old);
    setStale(false);
    if (!old || provider === "mock") return;
    api<Preview>("/ai/preview", { task: old.task, nodes: ids, question: q, timezone: localZone() })
      .then((p) => setStale(p.key !== old.key))
      .catch(() => {
        // The check is only a hint; the run itself re-verifies the key.
      });
  }, [k]); // eslint-disable-line react-hooks/exhaustive-deps

  // Switching task changes the body, which resets the flow; open the preview once it has.
  const pendingOpen = useRef(false);
  useEffect(() => {
    if (flow.phase === "idle" && pendingOpen.current) {
      pendingOpen.current = false;
      flow.open();
    }
  });

  if (provider === "mock")
    return (
      <div>
        <p className={styles.plain}>云端 AI 未启用，这里不会生成分析。可以读上面的原文，把自己的理解写下来存进点子库。</p>
        <Understanding topic={"own." + sel} source="explore" sources={quoteSources(items)} />
      </div>
    );


  async function send() {
    const p = flow.preview;
    const r = await flow.confirm();
    if (!r || !p) return;
    if (!r.enabled) return toast({ text: r.message, tone: "info" });
    const next = { task, key: p.key, result: r };
    setKept(next);
    setStale(false);
    try {
      sessionStorage.setItem(k, JSON.stringify(next));
    } catch {
      // Not stored: the result is still on screen.
    }
  }

  function discard() {
    sessionStorage.removeItem(k);
    setKept(null);
    toast({ text: "已放弃这份结果。存进点子库的内容不受影响。" });
  }

  const byNode = Object.fromEntries(items.map((x) => [x.node, x]));
  const r = kept?.result;
  const busy = flow.phase === "previewing" || flow.phase === "running";

  return (
    <div>
      <p className={styles.plain}>
        想让 AI 帮你看得更深，可以选一种。点了之后先列出会发送哪几段，由你确认。
      </p>
      <div className={styles.deeperBtns}>
        {(["explore", "distill"] as Task[]).map((t) => (
          <Button
            key={t}
            variant="secondary"
            selected={!!flow.preview && task === t}
            loading={busy && task === t}
            disabled={busy && task !== t}
            onClick={() => {
              if (t !== task) {
                pendingOpen.current = true;
                setTask(t);
              } else flow.open();
            }}
          >
            {TASK_NAME[t]}
          </Button>
        ))}
      </div>
      <p className="hint">深入探索：看这几段之间的联系和变化。想法蒸馏：从具体经历里提炼可以继续想、可以迁移的认识。</p>
      <SendPreview
        preview={flow.preview}
        error={flow.error}
        running={flow.phase === "running"}
        total={ids.length}
        onConfirm={send}
        onCancel={flow.cancel}
        onRepreview={flow.open}
      />
      {r && kept && (
        <section className={styles.result} aria-label={TASK_NAME[kept.task] + "的结果"} data-result>
          <h3 className={styles.resultTitle}>{TASK_NAME[kept.task]}的结果</h3>
          {r.reused && <p className="hint">这是之前对同样内容的结果，没有再次发送。</p>}
          {stale && <p className={styles.staleNote}>上面的原文或问题在这之后改过，这份结果基于旧内容。要更新请重新点“{TASK_NAME[kept.task]}”，会先列出新内容再由你确认。</p>}
          {r.message && !r.theme && <p className={styles.plain}>{r.message}</p>}
          {r.theme && (
            <Block label="AI 推测" title="主题">
              <p className={styles.theme}>{r.theme}</p>
            </Block>
          )}
          {!!r.quotes?.length && (
            <Block label="你的原话" title="AI 引用的原文，已逐字核对">
              {r.quotes.map((c, i) => (
                <CiteLine key={i} c={c} byNode={byNode} big />
              ))}
            </Block>
          )}
          {r.evidence && (r.evidence.tags.length || r.evidence.terms.length || r.evidence.memories.length) ? (
            <Block label="客观依据" title="由拾光根据你的内容算出，不来自 AI">
              <ul className={styles.basisList}>
                {r.evidence.tags.map((t) => (
                  <li key={"t" + t.text}>共同标签：#{t.text}</li>
                ))}
                {r.evidence.terms.map((t) => (
                  <li key={"w" + t.text}>原文都写到：“{t.text}”</li>
                ))}
                {r.evidence.memories.map((t) => (
                  <li key={"m" + t.text}>你认可的认识：“{t.text}”</li>
                ))}
              </ul>
            </Block>
          ) : null}
          {!!r.inferences?.length && (
            <Block label="AI 推测" title="可能的认识，每条都附原文依据">
              {r.inferences.map((p, i) => (
                <div key={i} className={styles.point}>
                  <p className={styles.pointText}>{p.text}</p>
                  {p.cites.map((c, j) => (
                    <CiteLine key={j} c={c} byNode={byNode} />
                  ))}
                  <Button size="s" variant="quiet" icon="quote" onClick={() => setInject({ text: `（AI 推测）${p.text}`, n: Date.now() })}>
                    引用到我的理解
                  </Button>
                </div>
              ))}
            </Block>
          )}
          {!!r.questions?.length && (
            <Block label="AI 推测" title="AI 提出的问题">
              {r.questions.map((p, i) => (
                <div key={i} className={styles.point}>
                  <p className={styles.pointText}>{p.text}</p>
                  {p.cites.map((c, j) => (
                    <CiteLine key={j} c={c} byNode={byNode} />
                  ))}
                  <Link className={styles.goLink} href={`/chat?ask=${encodeURIComponent(p.text)}`}>
                    拿去记忆对话里继续问 →
                  </Link>
                </div>
              ))}
            </Block>
          )}
          {!!r.dropped && <p className="hint num">另有 {r.dropped} 处引用在原文里核对不上，已经去掉。</p>}
          <Block label="我的理解" title="只有你写下的才算你的认识">
            <Understanding
              topic={"own." + sel}
              label="写下你自己的理解（可以改写上面的说法）"
              source={kept.task === "distill" ? "distill" : "explore"}
              sources={citeSources(r, byNode)}
              ideaLinks={[...new Set(allCites(r).map((c) => c.node).filter((n) => n.startsWith("i:")))]}
              inject={inject}
            />
          </Block>
          <div className={styles.resultActions}>
            <a className={styles.goLink} href="#layer-1">
              ↑ 回到原文
            </a>
            <Link className={styles.goLink} href={`/chat?ask=${encodeURIComponent(q || r.theme || "")}`}>
              继续对话 →
            </Link>
            <Button size="s" variant="quiet" icon="close" onClick={discard}>
              放弃这份结果
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}


function Block({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  return (
    <div className={styles.block} data-kind={label}>
      <p className={styles.blockHead}>
        <span className={label.startsWith("AI") ? styles.tagAi : styles.tagOwn}>{label}</span>
        <span className={styles.meta}>{title}</span>
      </p>
      {children}
    </div>
  );
}

function CiteLine({ c, byNode, big }: { c: Cite; byNode: Record<string, Material>; big?: boolean }) {
  const kind = byNode[c.node]?.kind === "idea" || c.node.startsWith("i:") ? "点子" : "日记";
  return (
    <p className={big ? styles.citeBig : styles.cite}>
      “{c.quote}”
      <span className={`${styles.meta} num`}>
        {" "}
        —— {md(c.date)} {kind} ·{" "}
        <Link href={nodeHref(c.node)} className={styles.inlineLink}>
          打开原文
        </Link>
      </span>
    </p>
  );
}

function allCites(r: Reflection): Cite[] {
  return [...(r.quotes || []), ...(r.inferences || []).flatMap((p) => p.cites), ...(r.questions || []).flatMap((p) => p.cites)];
}
function citeSources(r: Reflection, byNode: Record<string, Material>): Source[] {
  return allCites(r)
    .filter((c) => c.node.startsWith("r:") && byNode[c.node])
    .map((c) => ({ record_id: c.node.slice(2), quote: c.quote }));
}
/** Without AI, a saved understanding still points at the records it was written about (first sentence of each). */
function quoteSources(items: Material[]): Source[] {
  return items
    .filter((x) => x.kind === "record")
    .slice(0, 12)
    .map((x) => ({ record_id: x.id, quote: (x.content.match(/[^。！？!?\n]+[。！？!?]?/) || [x.content])[0].trim() }))
    .filter((s) => s.quote);
}
