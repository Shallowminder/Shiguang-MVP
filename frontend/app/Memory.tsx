import { useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import { api } from "./api";
export type MatchedFact = {
  id: string;
  fact_type: string;
  fact_content: string;
  source_quote: string;
  user_corrected: boolean;
};
export type Hit = {
  id: string;
  record_date: string;
  quote: string;
  keyword: boolean;
  similarity: number;
  matched_facts?: MatchedFact[];
  source_type?: "record" | "fact";
  fact_id?: string;
  fact_type?: string;
  user_corrected?: boolean;
  source_quote?: string;
};
const factLabels: Record<string, string> = {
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
export function Source({
  item,
  open,
}: {
  item: Hit;
  open: (id: string) => void;
}) {
  return (
    <button className="source" onClick={() => open(item.id)}>
      <span className="flex items-center justify-between">
        <time>{item.record_date}</time>
        <ChevronRight size={16} />
      </span>
      {item.source_type === "fact" ? (
        <span className="memory-citation">
          <small>
            {item.user_corrected ? "你修正后的理解" : "你已确认的理解"}
            {item.fact_type ? " · " + (factLabels[item.fact_type] || "记忆") : ""}
          </small>
          <span className="whitespace-pre-wrap">{item.quote}</span>
          {item.source_quote && (
            <small className="memory-original">原文依据：「{item.source_quote}」</small>
          )}
        </span>
      ) : (
        <>
          <span className="whitespace-pre-wrap">{item.quote}</span>
          {item.matched_facts?.map((fact) => (
            <span className="memory-correction" key={fact.id}>
              <small>{fact.user_corrected ? "你修正后的理解" : "你已确认的理解"}</small>
              <span>{fact.fact_content}</span>
              <small className="memory-original">原文依据：「{fact.source_quote}」</small>
            </span>
          ))}
        </>
      )}
    </button>
  );
}
export function Memory({ open }: { open: (id: string) => void }) {
  const [query, set] = useState(""),
    [mode, choose] = useState("hybrid"),
    [start, from] = useState(""),
    [end, to] = useState("");
  const [hits, list] = useState<Hit[]>(),
    [note, info] = useState(""),
    [busy, wait] = useState(false);
  async function search(q: string) {
    if (!q.trim()) return;
    set(q);
    wait(true);
    info("");
    list(undefined);
    try {
      const v = await api("/search", {
        q,
        mode,
        start: start || null,
        end: end || null,
      });
      list(v.results);
      if (v.degraded) info("向量模型不可用，本次只使用关键词。");
    } catch (e) {
      info((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <h1>我的记忆</h1>
      <form
        className="paper my-6 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          search(query);
        }}
      >
        <div className="flex gap-2">
          <input
            aria-label="搜索内容"
            maxLength={400}
            placeholder="试试描述一段往事…"
            value={query}
            onChange={(e) => set(e.target.value)}
          />
          <button disabled={busy || !query.trim()} className="primary shrink-0">
            <Search size={17} />
            搜索
          </button>
        </div>
        <div className="filters">
          <select
            aria-label="搜索模式"
            value={mode}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="hybrid">混合检索</option>
            <option value="keyword">关键词</option>
            <option value="semantic">语义检索</option>
          </select>
          <input
            type="date"
            aria-label="开始日期"
            value={start}
            max={end}
            onChange={(e) => from(e.target.value)}
          />{" "}
          至{" "}
          <input
            type="date"
            aria-label="结束日期"
            value={end}
            min={start}
            onChange={(e) => to(e.target.value)}
          />
        </div>
      </form>
      {busy && <p>正在检索你的记录…</p>}
      {note && <p>{note}</p>}
      {hits ? (
        <>
          <h2>{hits.length ? "相关记录" : "没有找到相关记录"}</h2>
          {hits.map((item) => (
            <Source key={item.id} item={item} open={open} />
          ))}
        </>
      ) : (
        !busy && (
          <div className="examples">
            {[
              "我之前提到过哪些职业困惑？",
              "最近有哪些事情让我感到开心？",
              "我什么时候开始对 AI 感兴趣？",
            ].map((q) => (
              <button onClick={() => search(q)} key={q}>
                {q}
              </button>
            ))}
          </div>
        )
      )}
    </>
  );
}
