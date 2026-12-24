import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import type { Entry } from "./api";
import { Cite } from "./Cite";
import {
  changeExplore,
  newId,
  useExploreState,
  type Decision,
  type ExploreState,
  type Observation,
  type Origin,
} from "./exploreStore";
import {
  analyze,
  indexText,
  sentences,
  setKey,
  type Pair,
  type Source,
} from "./match";
import { StarMap } from "./StarMap";
import styles from "./Explore.module.css";

export type Seed = { tab: number; ids?: string[]; entry?: Entry };
const tabs = ["探索", "点子", "星图"];

function when(at: number) {
  return new Date(at).toLocaleString("zh-CN");
}

function ObservationCard({
  item,
  saved,
  persist,
  rows,
  open,
}: {
  item: Observation;
  saved: boolean;
  persist: (item: Observation, text?: string) => boolean;
  rows: Entry[];
  open: (id: string) => void;
}) {
  const [draft, edit] = useState<string | null>(null);
  const latest = item.revisions[item.revisions.length - 1];
  const current = latest?.text ?? item.original;
  return (
    <div className={styles.card}>
      <small>{latest ? "按你的纠正" : "本地观察 · 待你判断"}</small>
      {draft === null ? (
        <p className={styles.lead}>{current}</p>
      ) : (
        <textarea
          aria-label="纠正后的观察"
          rows={3}
          maxLength={600}
          value={draft}
          onChange={(e) => edit(e.target.value)}
        />
      )}
      <div className={styles.actions}>
        {draft === null ? (
          <>
            {!saved && (
              <button type="button" onClick={() => persist(item)}>
                保存观察
              </button>
            )}
            <button type="button" onClick={() => edit(current)}>
              纠正观察
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={!draft.trim() || draft.trim() === current}
              onClick={() => {
                if (persist(item, draft.trim())) edit(null);
              }}
            >
              保存纠正
            </button>
            <button type="button" onClick={() => edit(null)}>
              放弃纠正
            </button>
          </>
        )}
      </div>
      <details className={styles.details}>
        <summary>
          依据{item.revisions.length > 0 ? "与修改历史" : ""}
        </summary>
        {item.revisions.length > 0 && (
          <ol className={styles.history}>
            <li>
              <small>最初的本地观察 · {when(item.created)}</small>
              <p>{item.original}</p>
            </li>
            {item.revisions.map((r, i) => (
              <li key={i}>
                <small>你的纠正 · {when(r.at)}</small>
                <p>{r.text}</p>
              </li>
            ))}
          </ol>
        )}
        {item.sources.map((s) => (
          <Cite key={s.id} source={s} rows={rows} open={open} />
        ))}
      </details>
    </div>
  );
}

export function Explore({
  owner,
  rows,
  seed,
  deleted,
  open,
  close,
}: {
  owner: string;
  rows: Entry[];
  seed: Seed;
  deleted: string[];
  open: (id: string) => void;
  close: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const { state, error: readError } = useExploreState(owner);
  const [error, fail] = useState("");
  const [message, note] = useState("");
  const [tab, change] = useState(seed.tab);
  const [ids, pick] = useState<string[]>([]);
  const [ran, run] = useState("");
  const [text, write] = useState("");
  const [cited, attach] = useState<Source[]>([]);
  const [inspired, trace] = useState<Origin[]>([]);
  const [entry, extract] = useState<Entry>();

  useEffect(() => {
    if (!modal.current?.open) modal.current?.showModal();
  }, []);
  useEffect(() => {
    change(seed.tab);
    note("");
    if (seed.ids?.length) pick(seed.ids);
    if (seed.entry) extract(seed.entry);
  }, [seed]);

  const items = useMemo(() => rows.map(indexText), [rows]);
  const picked = items.filter((x) => ids.includes(x.row.id));
  const key = setKey(picked.map((x) => x.row.id));
  const done = picked.length > 1 && ran === key;
  const result = useMemo(
    () =>
      done ? analyze(items.filter((x) => ids.includes(x.row.id))) : undefined,
    [done, items, ids],
  );
  const stored = state.observations.find((o) => o.key === key);
  const past = state.observations.filter((o) => !result || o.key !== key);
  // Text still being composed must not resurrect a deleted record.
  const sources = cited.filter((s) => !deleted.includes(s.id));
  const origins = inspired.filter(
    (o) => !o.ids.some((id) => deleted.includes(id)),
  );
  const extracting = entry && !deleted.includes(entry.id) ? entry : undefined;

  function commit(fn: (s: ExploreState) => ExploreState) {
    const problem = changeExplore(owner, fn);
    fail(problem);
    return !problem;
  }
  function leave() {
    if (text.trim() && !confirm("放弃尚未保存的点子？")) return;
    close();
  }
  function go(n: number) {
    change(n);
    note("");
  }
  function compose(value: string, from: Source[]) {
    // Append, so an idea already being written is never replaced.
    write((old) => {
      if (old.includes(value)) return old;
      return (old.trim() ? old + "\n" + value : value).slice(0, 2000);
    });
    attach((old) => [
      ...old,
      ...from.filter(
        (s) => !old.some((x) => x.id === s.id && x.quote === s.quote),
      ),
    ]);
    note("");
  }
  function toIdea(value: string, from: Source[], origin: string) {
    extract(undefined);
    compose(value, from);
    // The question names terms from every selected record's shared content.
    trace((old) =>
      old.some((o) => o.text === origin)
        ? old
        : [...old, { text: origin, ids: picked.map((x) => x.row.id) }],
    );
    change(1);
  }
  function saveIdea() {
    if (!text.trim()) return;
    const idea = {
      id: newId(),
      text: text.trim(),
      sources,
      origins,
      created: Date.now(),
    };
    if (!commit((s) => ({ ...s, ideas: [idea, ...s.ideas] }))) return;
    write("");
    attach([]);
    trace([]);
    extract(undefined);
    note("已存入点子库");
  }
  function observe(item: Observation, correction?: string) {
    return commit((s) => {
      const base = s.observations.find((o) => o.key === item.key) || item;
      const next = correction
        ? {
            ...base,
            revisions: [
              ...base.revisions,
              { text: correction, at: Date.now() },
            ],
          }
        : base;
      return {
        ...s,
        observations: [
          next,
          ...s.observations.filter((o) => o.key !== item.key),
        ],
      };
    });
  }
  function decide(pair: Pair, status: Decision["status"] | null) {
    const { key, a, b, terms } = pair;
    commit((s) => {
      const rest = s.links.filter((l) => l.key !== key);
      return {
        ...s,
        links: status
          ? [...rest, { key, a, b, terms, status, updated: Date.now() }]
          : rest,
      };
    });
  }

  return (
    <dialog
      ref={modal}
      className={styles.panel}
      aria-label="自我探索"
      onCancel={(e) => {
        e.preventDefault();
        leave();
      }}
      onClose={close}
    >
      <header className={styles.head}>
        <h2>自我探索</h2>
        <button type="button" aria-label="关闭探索" onClick={leave}>
          <X size={20} />
        </button>
      </header>
      <div className={styles.tabs}>
        {tabs.map((name, i) => (
          <button
            type="button"
            key={name}
            aria-pressed={tab === i}
            onClick={() => go(i)}
          >
            {name}
          </button>
        ))}
      </div>
      <small className={styles.scope}>
        本地规则分析，非大模型生成。仅使用已加载的最近 {rows.length}{" "}
        条记录，结果只存于此浏览器。
      </small>
      {(error || readError) && <p role="alert">{error || readError}</p>}

      {tab === 0 && (
        <>
          <h3>选择想放在一起看的记录</h3>
          {rows.length ? (
            <ul className={styles.records}>
              {rows.map((r) => (
                <li key={r.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={ids.includes(r.id)}
                      onChange={(e) =>
                        pick(
                          e.target.checked
                            ? [...ids, r.id]
                            : ids.filter((id) => id !== r.id),
                        )
                      }
                    />
                    <span>
                      <time dateTime={r.record_date}>{r.record_date}</time>
                      <span className={styles.snippet}>
                        {r.content.trim().slice(0, 100)}
                      </span>
                    </span>
                  </label>
                  <div className={styles.actions}>
                    <button type="button" onClick={() => open(r.id)}>
                      查看原文
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        extract(r);
                        go(1);
                      }}
                    >
                      摘为点子
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.quiet}>还没有可供探索的记录。</p>
          )}
          <div className={styles.bar}>
            <small>
              已选 {picked.length} 条{picked.length < 2 ? "，至少需要两条" : ""}
            </small>
            {picked.length > 0 && (
              <button type="button" onClick={() => pick([])}>
                清空选择
              </button>
            )}
            <button
              type="button"
              className={styles.main}
              disabled={picked.length < 2}
              onClick={() => run(key)}
            >
              开始探索
            </button>
          </div>

          {result === null && (
            <p className={styles.quiet} role="status">
              这些记录没有找到足够的共同词语，因此不生成启发。可以换几条再试。
            </p>
          )}
          {result && (
            <>
              <h3>共同内容：{result.themes.join("、")}</h3>
              <ObservationCard
                key={key}
                item={
                  stored || {
                    key,
                    original: result.observation,
                    sources: result.sources,
                    created: Date.now(),
                    revisions: [],
                  }
                }
                saved={!!stored}
                persist={observe}
                rows={rows}
                open={open}
              />
              <h3>换几个角度问自己</h3>
              {result.prompts.map((p) => (
                <div key={p.angle} className={styles.card}>
                  <small>{p.angle}</small>
                  <p className={styles.lead}>{p.question}</p>
                  <details className={styles.details}>
                    <summary>依据 {p.cites.length} 段原文</summary>
                    {p.cites.map((s, i) => (
                      <Cite key={i} source={s} rows={rows} open={open} />
                    ))}
                  </details>
                  <div className={styles.actions}>
                    <button
                      type="button"
                      onClick={() =>
                        toIdea(
                          p.question,
                          p.cites,
                          `启发 · ${p.angle}：${p.question}`,
                        )
                      }
                    >
                      存为点子
                    </button>
                  </div>
                </div>
              ))}
              <h3>想法蒸馏</h3>
              <div className={styles.card}>
                <small>只摘取包含共同词语的原句，不改写</small>
                {result.distilled.map((s) => (
                  <Cite key={s.id} source={s} rows={rows} open={open} />
                ))}
                <div className={styles.actions}>
                  <button
                    type="button"
                    onClick={() =>
                      toIdea(
                        result.distilled.map((s) => s.quote).join("\n"),
                        result.distilled,
                        "想法蒸馏：" + result.themes.join("、"),
                      )
                    }
                  >
                    提炼为点子
                  </button>
                </div>
              </div>
            </>
          )}
          {past.length > 0 && (
            <details className={styles.details}>
              <summary>已保存的观察（{past.length}）</summary>
              {past.map((o) => (
                <ObservationCard
                  key={o.key}
                  item={o}
                  saved
                  persist={observe}
                  rows={rows}
                  open={open}
                />
              ))}
            </details>
          )}
        </>
      )}

      {tab === 1 && (
        <>
          <form
            className={styles.form}
            onSubmit={(e) => {
              e.preventDefault();
              saveIdea();
            }}
          >
            <textarea
              aria-label="点子内容"
              rows={3}
              maxLength={2000}
              placeholder="一个还没成形的想法，也可以先放在这里…"
              value={text}
              onChange={(e) => {
                write(e.target.value);
                note("");
              }}
            />
            {extracting && (
              <div className={styles.extract}>
                <small>
                  从 {extracting.record_date} 的记录中选择要引用的句子
                </small>
                <div className={styles.sentences}>
                  {sentences(extracting.content).map((s, i) => (
                    <button
                      type="button"
                      key={i}
                      disabled={sources.some(
                        (x) => x.id === extracting.id && x.quote === s,
                      )}
                      onClick={() =>
                        compose(s, [
                          {
                            id: extracting.id,
                            date: extracting.record_date,
                            quote: s,
                          },
                        ])
                      }
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {origins.map((o) => (
              <p key={o.text} className={styles.origin}>
                来自{o.text}
              </p>
            ))}
            {sources.map((s, i) => (
              <div key={i}>
                <Cite source={s} rows={rows} open={open} />
                <button
                  type="button"
                  className={styles.detach}
                  onClick={() => attach(cited.filter((x) => x !== s))}
                >
                  移除此来源
                </button>
              </div>
            ))}
            <div className={styles.bar}>
              <small role="status">{message}</small>
              <button className={styles.main} disabled={!text.trim()}>
                保存点子
              </button>
            </div>
          </form>
          <h3>点子库</h3>
          {!state.ideas.length && (
            <p className={styles.quiet}>
              还没有点子。可以随手记下，或从记录和启发中提取。
            </p>
          )}
          {state.ideas.map((idea) => (
            <div key={idea.id} className={styles.card}>
              <small>
                {when(idea.created)} ·{" "}
                {idea.sources.length
                  ? idea.sources.length + " 处来源"
                  : "独立快记"}
              </small>
              <p className={styles.lead}>{idea.text}</p>
              {idea.origins.map((o) => (
                <p key={o.text} className={styles.origin}>
                  来自{o.text}
                </p>
              ))}
              {idea.sources.length > 0 && (
                <details className={styles.details}>
                  <summary>查看来源</summary>
                  {idea.sources.map((s, i) => (
                    <Cite key={i} source={s} rows={rows} open={open} />
                  ))}
                </details>
              )}
              <div className={styles.actions}>
                <button
                  type="button"
                  onClick={() => {
                    if (confirm("删除这条点子？原始记录不会受到影响。"))
                      commit((s) => ({
                        ...s,
                        ideas: s.ideas.filter((x) => x.id !== idea.id),
                      }));
                  }}
                >
                  删除点子
                </button>
              </div>
            </div>
          ))}
        </>
      )}

      {tab === 2 && (
        <StarMap
          items={items}
          rows={rows}
          links={state.links}
          decide={decide}
          open={open}
        />
      )}
    </dialog>
  );
}
