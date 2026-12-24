"use client";
import { useEffect, useState } from "react";
import { api } from "../../app/api";
import { dateIn, localZone, md } from "../../lib/time";
import type { JournalRecord, Page } from "../../lib/types";
import { Button, Checkbox, FilterBar, Loading, Segmented, useToast, type Chip, type Facet } from "../../ui";
import { useSuggestions } from "../context/useSuggestions";
import { DateFilter, TagFilter } from "../records/FilterPanels";
import type { Materials } from "./types";
import { MAX_NODES, type ExploreState } from "./url";
import styles from "./Explore.module.css";

type Entry = { node: string; kind: "record" | "idea"; date: string; text: string };
type Idea = JournalRecord & { created_at: string };

const ideaDate = (i: Idea) => dateIn(new Date(i.occurred_at || i.created_at), i.timezone || "Asia/Shanghai");
const IDEA_PAGES = 10; // date filter on ideas is applied here, over at most 300 ideas

/** Choose from every record and idea (server-side search, tags, dates; paged), plus the question. */
export function Picker({ s, go }: { s: ExploreState; go: (n: Partial<ExploreState>, push?: boolean) => void }) {
  const toast = useToast();
  const sug = useSuggestions(true);
  const today = dateIn(new Date(), localZone());
  const [known, setKnown] = useState<Record<string, Entry>>({});
  const [list, setList] = useState<{ items: Entry[]; more: boolean; offset: number } | null>(null);
  const [error, setError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [pq, setPq] = useState(s.pq);
  const [question, setQuestion] = useState(s.q);
  const [n, reload] = useState(0);
  const filterKey = JSON.stringify([s.pk, s.pq, s.ptags, s.pstart, s.pend, n]);

  // Debounced text fields write to the address, so refresh keeps them.
  useEffect(() => setPq(s.pq), [s.pq]);
  useEffect(() => {
    if (pq === s.pq) return;
    const t = setTimeout(() => go({ pq }), 300);
    return () => clearTimeout(t);
  }, [pq]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (question === s.q) return;
    const t = setTimeout(() => go({ q: question }), 400);
    return () => clearTimeout(t);
  }, [question]); // eslint-disable-line react-hooks/exhaustive-deps

  // Selected nodes from the address: fetch their excerpts once so the tray can name them.
  useEffect(() => {
    const missing = s.ids.filter((n) => !known[n]);
    if (!missing.length) return;
    api<Materials>("/explore/materials", { nodes: missing })
      .then((m) => setKnown((k) => ({ ...k, ...Object.fromEntries(m.items.map((x) => [x.node, { node: x.node, kind: x.kind, date: x.date, text: x.content }])) })))
      .catch(() => {
        // A deleted node: the essay view reports and drops it; here the tray shows it as unnamed.
      });
  }, [s.ids.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  async function fetchPage(offset: number, signal?: AbortSignal): Promise<{ items: Entry[]; more: boolean; offset: number }> {
    if (s.pk === "record") {
      const r = await api<Page<JournalRecord>>("/archive", { q: s.pq, tags: s.ptags, start: s.pstart || null, end: s.pend || null, offset }, "POST", signal);
      return { items: r.items.map((x) => ({ node: "r:" + x.id, kind: "record", date: x.record_date, text: x.content })), more: r.more, offset: offset + r.items.length };
    }
    // /ideas/search has no dates: page through and keep the ones inside the range.
    let items: Entry[] = [];
    let off = offset;
    let more = true;
    for (let i = 0; more && i < (s.pstart || s.pend ? IDEA_PAGES : 1); i++) {
      const r = await api<Page<Idea>>("/ideas/search", { q: s.pq, tags: s.ptags, archived: null, offset: off }, "POST", signal);
      off += r.items.length;
      more = r.more;
      items = items.concat(
        r.items
          .map((x) => ({ node: "i:" + x.id, kind: "idea" as const, date: ideaDate(x), text: x.content }))
          .filter((x) => (!s.pstart || x.date >= s.pstart) && (!s.pend || x.date <= s.pend)),
      );
    }
    return { items, more, offset: off };
  }

  useEffect(() => {
    const ctl = new AbortController();
    setList(null);
    setError("");
    fetchPage(0, ctl.signal)
      .then((r) => {
        setList(r);
        setKnown((k) => ({ ...k, ...Object.fromEntries(r.items.map((x) => [x.node, x])) }));
      })
      .catch((e) => !ctl.signal.aborted && setError(e.message));
    return () => ctl.abort();
  }, [filterKey]); // eslint-disable-line react-hooks/exhaustive-deps

  async function more() {
    if (!list) return;
    setLoadingMore(true);
    try {
      const r = await fetchPage(list.offset);
      setList({ items: [...list.items, ...r.items], more: r.more, offset: r.offset });
      setKnown((k) => ({ ...k, ...Object.fromEntries(r.items.map((x) => [x.node, x])) }));
    } catch (e) {
      toast({ text: (e as Error).message, tone: "error", action: { label: "重试", onClick: more } });
    } finally {
      setLoadingMore(false);
    }
  }

  const chosen = new Set(s.ids);
  function toggle(node: string, on: boolean) {
    if (on && s.ids.length >= MAX_NODES) return toast({ text: `一次最多放 ${MAX_NODES} 段` });
    go({ ids: on ? [...s.ids, node] : s.ids.filter((x) => x !== node) });
  }
  function takeAll() {
    if (!list) return;
    const add = list.items.map((x) => x.node).filter((n) => !chosen.has(n));
    const room = MAX_NODES - s.ids.length;
    go({ ids: [...s.ids, ...add.slice(0, room)] });
    if (add.length > room) toast({ text: `一次最多放 ${MAX_NODES} 段，只放进了前 ${room} 段` });
  }

  const facets: Facet[] = [
    { key: "tag", label: "标签", count: s.ptags.length, panel: () => <TagFilter value={s.ptags} onChange={(ptags) => go({ ptags })} s={sug} suggest={sug.suggestTags} /> },
    { key: "date", label: "时间段", count: s.pstart || s.pend ? 1 : 0, panel: () => <DateFilter start={s.pstart} end={s.pend} today={today} onChange={(pstart, pend) => go({ pstart, pend })} /> },
  ];
  const chips: Chip[] = [
    ...s.ptags.map((t) => ({ key: "t" + t, label: "#" + t, onRemove: () => go({ ptags: s.ptags.filter((x) => x !== t) }) })),
    ...(s.pstart || s.pend ? [{ key: "d", label: `${s.pstart ? md(s.pstart) : "最早"} — ${s.pend ? md(s.pend) : "今天"}`, onRemove: () => go({ pstart: "", pend: "" }) }] : []),
  ];
  const unpicked = list?.items.filter((x) => !chosen.has(x.node)).length ?? 0;

  return (
    <>
      <div className={`spread ${styles.sec}`}>
        <div className={styles.mark}>
          已选 <b className="num">{s.ids.length}</b>
        </div>
        <div className={styles.tray} aria-label="已选">
          {s.ids.length ? (
            <ul className={styles.trayList}>
              {s.ids.map((n) => {
                const e = known[n];
                return (
                  <li key={n} className={styles.trayItem}>
                    <span className={`${styles.meta} num`}>{e ? `${md(e.date)} · ${e.kind === "idea" ? "点子" : "日记"}` : "…"}</span>
                    <span className={styles.trayText}>{e ? e.text.slice(0, 40) + (e.text.length > 40 ? "…" : "") : "正在读取"}</span>
                    <button type="button" className={styles.x} aria-label={`移除：${e?.text.slice(0, 20) || n}`} onClick={() => toggle(n, false)}>
                      ×
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="hint">还没选。从下面勾选日记或点子，日记和点子可以混在一起。</p>
          )}
          <label className={styles.qLabel} htmlFor="explore-q">
            你想问什么（可以不写）
          </label>
          <textarea
            id="explore-q"
            className={styles.qArea}
            value={question}
            maxLength={400}
            rows={2}
            placeholder="比如：这几次我为什么都等到准备好了才开始？"
            onChange={(e) => setQuestion(e.target.value)}
          />
          <div className={styles.trayActions}>
            {s.ids.length > 0 ? (
              <Button variant="primary" onClick={() => go({ pick: false, q: question }, true)}>
                放在一起看
              </Button>
            ) : null}
            {s.ids.length > 0 && (
              <Button variant="quiet" onClick={() => go({ ids: [] })}>
                清空选择
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className={`spread ${styles.sec}`}>
        <div className={styles.mark}>从这里选</div>
        <div>
          <FilterBar
            search={pq}
            onSearch={setPq}
            searchLabel="搜索日记或点子"
            placeholder={s.pk === "idea" ? "找一个点子" : "找一句写过的话"}
            facets={facets}
            chips={chips}
            onClear={chips.length ? () => go({ ptags: [], pstart: "", pend: "" }) : undefined}
            extra={
              <Segmented
                label="内容类型"
                value={s.pk}
                onChange={(pk) => go({ pk })}
                options={[
                  { value: "record", label: "日记" },
                  { value: "idea", label: "点子" },
                ]}
              />
            }
          />
          {error ? (
            <p className="hint" role="alert">
              {error}{" "}
              <Button size="s" variant="quiet" onClick={() => reload((x) => x + 1)}>
                重试
              </Button>
            </p>
          ) : !list ? (
            <Loading />
          ) : !list.items.length ? (
            <p className="hint">{s.pk === "idea" ? "没有符合条件的点子。" : "没有符合条件的日记。"}</p>
          ) : (
            <>
              {unpicked > 1 && (
                <div className={styles.takeAll}>
                  <Button size="s" variant="quiet" icon="plus" onClick={takeAll}>
                    把列表里的 {unpicked} 段都选上
                  </Button>
                </div>
              )}
              <ul className={styles.pickList} aria-label="可选内容">
                {list.items.map((x) => (
                  <li key={x.node} className={styles.pickItem}>
                    <Checkbox checked={chosen.has(x.node)} onChange={(on) => toggle(x.node, on)}>
                      <span className={`${styles.meta} num`}>
                        {md(x.date)}
                        {x.kind === "idea" ? " · 点子" : ""}
                      </span>
                      <span className={styles.pickText}>{x.text}</span>
                    </Checkbox>
                  </li>
                ))}
              </ul>
              {list.more && (
                <Button size="s" onClick={more} loading={loadingMore}>
                  加载更多
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}

