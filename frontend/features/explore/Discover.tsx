"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../app/api";
import { md } from "../../lib/time";
import type { Discovery, Evidence, NodeSummary } from "../../lib/types";
import { Button, EmptyState, Loading, useToast } from "../../ui";
import { newId } from "../write/drafts";
import { nodeHref } from "../ai/types";
import type { Materials } from "./types";
import { writeExplore } from "./url";
import styles from "./Explore.module.css";

type Pair = Discovery["items"][number];
const pairKey = (p: Pair) => p.a.node + "|" + p.b.node;

/** Each line of evidence the server computed, in words. Nothing here is generated. */
export function basisLines(e: Evidence) {
  const out: string[] = [];
  if (e.tags.length) out.push("共同标签 " + e.tags.map((t) => "#" + t).join(" "));
  if (e.terms.length) out.push("都写到 " + e.terms.slice(0, 4).map((t) => `“${t}”`).join("、"));
  if (e.memories.length) out.push("都关联你认可的“" + e.memories.join("”“") + "”");
  if (e.similarity && !e.tags.length && !e.terms.length && !e.memories.length) out.push("整体内容相近");
  if (e.same_day) out.push("写在同一天");
  return out;
}

/** System discovery over the whole account (POST /explore/discover), with accept, ignore and explore. */
export function Discover() {
  const toast = useToast();
  const router = useRouter();
  const [data, setData] = useState<Discovery | null>(null);
  const [error, setError] = useState("");
  const [n, reload] = useState(0);
  const [full, setFull] = useState<Record<string, Record<string, string> | "loading">>({});
  const [busy, setBusy] = useState("");

  useEffect(() => {
    const ctl = new AbortController();
    setError("");
    api<Discovery>("/explore/discover", { limit: 12 }, "POST", ctl.signal)
      .then(setData)
      .catch((e) => !ctl.signal.aborted && setError(e.message));
    return () => ctl.abort();
  }, [n]);

  const drop = (p: Pair) => setData((d) => d && { ...d, items: d.items.filter((x) => pairKey(x) !== pairKey(p)) });

  async function expand(p: Pair) {
    const k = pairKey(p);
    if (full[k]) return setFull(({ [k]: _, ...rest }) => rest);
    setFull((f) => ({ ...f, [k]: "loading" }));
    try {
      const m = await api<Materials>("/explore/materials", { nodes: [p.a.node, p.b.node] });
      setFull((f) => ({ ...f, [k]: Object.fromEntries(m.items.map((x) => [x.node, x.content])) }));
    } catch (e) {
      setFull(({ [k]: _, ...rest }) => rest);
      toast({ text: (e as Error).message, tone: "error" });
    }
  }

  const decide = useCallback(
    async (p: Pair, status: "confirmed" | "ignored") => {
      const k = pairKey(p);
      if (busy) return;
      setBusy(k);
      try {
        const link = await api<{ id: string }>("/links", { a: p.a.node, b: p.b.node, status, client_id: newId() });
        drop(p);
        toast({
          text: status === "confirmed" ? "已记下这层联系，星图里会用实线连起来" : "已忽略，以后不再建议这一组",
          action: {
            label: "撤销",
            onClick: async () => {
              try {
                await api(`/links/${link.id}`, undefined, "DELETE");
                reload((x) => x + 1);
              } catch (e) {
                toast({ text: (e as Error).message, tone: "error" });
              }
            },
          },
        });
      } catch (e) {
        toast({ text: (e as Error).message, tone: "error", action: { label: "重试", onClick: () => decide(p, status) } });
      } finally {
        setBusy("");
      }
    },
    [busy, toast],
  );

  if (error)
    return (
      <div className="spread">
        <div />
        <EmptyState icon="info" title="暂时打不开系统发现" action={<Button size="s" onClick={() => reload((x) => x + 1)}>重试</Button>}>
          {error}
        </EmptyState>
      </div>
    );
  if (!data)
    return (
      <div className="spread">
        <div />
        <Loading />
      </div>
    );
  if (!data.items.length)
    return (
      <div className="spread">
        <div />
        <EmptyState
          title="暂时没有发现足够明确的联系"
          action={
            <Button size="s" onClick={() => router.push(writeExplore({ ids: [], q: "", pick: true, pk: "record", pq: "", ptags: [], pstart: "", pend: "" }))}>
              自己选几段
            </Button>
          }
        >
          只有共同的标签、写到同样的词或你认可的认识才算依据。写得多了，这里会慢慢出现。
        </EmptyState>
      </div>
    );

  return (
    <ol className={styles.found} aria-label="系统发现">
      {data.items.map((p, i) => {
        const k = pairKey(p);
        const texts = full[k];
        const more = [p.a, p.b].some((x) => shownText(x, p.evidence.quotes[x.node]) !== x.excerpt || x.excerpt.length >= EXCERPT_MAX);
        return (
          <li key={k} className={`spread ${styles.pair}`} data-pair={k}>
            <div className={`${styles.mark} num`}>
              <b>{String(i + 1).padStart(2, "0")}</b>
            </div>
            <div>
              {[p.a, p.b].map((x) => (
                <Side key={x.node} x={x} quote={p.evidence.quotes[x.node]} full={texts && texts !== "loading" ? texts[x.node] : undefined} />
              ))}
              <p className={styles.basis}>
                <span className={styles.basisK}>依据</span>
                {basisLines(p.evidence).join(" · ")}
              </p>
              <div className={styles.pairActions}>
                {more && (
                  <Button size="s" variant="quiet" onClick={() => expand(p)} loading={texts === "loading"} aria-expanded={!!texts && texts !== "loading"}>
                    {texts && texts !== "loading" ? "收起原文" : "展开原文"}
                  </Button>
                )}
                <Button size="s" variant="quiet" icon="check" onClick={() => decide(p, "confirmed")} disabled={busy === k}>
                  认可这层联系
                </Button>
                <Button size="s" variant="quiet" icon="close" onClick={() => decide(p, "ignored")} disabled={busy === k}>
                  忽略
                </Button>
                <Link className={styles.goLink} href={writeExplore({ ids: [p.a.node, p.b.node], q: "", pick: false, pk: "record", pq: "", ptags: [], pstart: "", pend: "" })}>
                  带去探索 →
                </Link>
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Length at which the discovery endpoint cuts an excerpt (backend explore.summary). */
const EXCERPT_MAX = 120;

/** What a side shows before expanding: the shared sentence when there is one, else the excerpt. */
function shownText(x: NodeSummary, quote: string | null | undefined): string {
  return quote && quote.length > 8 ? quote : x.excerpt;
}

function Side({ x, quote, full }: { x: NodeSummary; quote: string | null | undefined; full?: string }) {
  const shown = shownText(x, quote);
  const cut = shown !== x.excerpt || x.excerpt.length >= EXCERPT_MAX;
  return (
    <div className={styles.side}>
      <p className={styles.sideText}>{full ?? (cut ? `${shown}…` : shown)}</p>
      <span className={`${styles.meta} num`}>
        {md(x.date)} · {x.kind === "idea" ? "点子" : "日记"} ·{" "}
        <Link href={nodeHref(x.node)} className={styles.inlineLink}>
          打开
        </Link>
      </span>
    </div>
  );
}
