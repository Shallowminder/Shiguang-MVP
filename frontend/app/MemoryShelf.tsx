import { useState } from "react";
import { ChevronRight, SlidersHorizontal } from "lucide-react";
import { api } from "./api";
import { DateRange, FilterText, useBrowse } from "./Browse";

export const labels: Record<string, string> = {
  event: "事件",
  person: "人物",
  emotion: "心情",
  weather: "天气",
  custom: "自定义",
  activity: "活动",
  topic: "主题",
  goal: "目标",
  time: "时间",
  location: "地点",
  preference: "偏好",
};
export type Fact = {
  id: string;
  provider: string;
  source_kind?: string;
  media_id?: string;
  confidence: number;
  fact_type: string;
  fact_content: string;
  source_quote: string;
  confirmation_status: string;
  user_corrected?: boolean;
};
export function provenance(f: Fact) {
  const source =
    f.source_kind === "audio"
      ? "语音转写"
      : f.source_kind === "image"
        ? "图片描述"
        : "正文";
  const level = f.confidence >= 0.8 ? "高" : f.confidence >= 0.5 ? "中" : "低";
  return (
    source +
    " · " +
    (f.provider === "mock"
      ? "模拟规则"
      : f.provider === "vision"
        ? "视觉模型"
        : "文字模型") +
    " · 原始可信度" +
    level +
    (f.fact_type === "emotion" ? " · 心情推测，需核对" : "")
  );
}
export const evidence = (f: Fact) =>
  f.source_kind === "image"
    ? "图像依据"
    : f.source_kind === "audio"
      ? "转写依据"
      : "原文依据";
type Item = Fact & { record_id: string; record_date: string };
export function reviewFact(
  rid: string,
  f: Fact,
  status: string,
  content?: string,
  kind?: string,
) {
  return api(
    "/records/" + rid + "/facts/" + f.id,
    {
      status,
      kind,
      content,
      expected_status: f.confirmation_status,
      expected_content: f.fact_content,
    },
    "PATCH",
  );
}

const states = {
  pending: "待确认",
  confirmed: "已确认",
  corrected: "我修正的",
  rejected: "已拒绝",
  ignored: "已忽略",
};
type Props = {
  changed: () => void;
  open: (id: string, fid?: string, edit?: boolean) => void;
  revision: number;
  compare: boolean;
};

export function MemoryShelf({ changed, open, revision, compare }: Props) {
  const [state, select] = useState<keyof typeof states>("pending");
  const [q, search] = useState(""),
    [kind, choose] = useState(compare ? "goal" : "");
  const [start, from] = useState(""),
    [end, to] = useState(""),
    [filters, toggle] = useState(false);
  const [busy, wait] = useState(false),
    [err, error] = useState(""),
    [refresh, update] = useState(0);
  const { items, status, pager } = useBrowse<Item>(
    "/memories",
    {
      q: q.trim(),
      kind,
      status: compare ? "confirmed" : state,
      compare,
      start: start || null,
      end: end || null,
    },
    revision + refresh,
    20,
  );
  async function review(f: Item, next: string) {
    wait(true);
    error("");
    try {
      await reviewFact(f.record_id, f, next);
      changed();
    } catch (e) {
      error((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="shelf">
      {!compare ? (
        <div className="state-tabs">
          {(Object.keys(states) as (keyof typeof states)[]).map((k) => (
            <button
              key={k}
              aria-pressed={state === k}
              onClick={() => {
                select(k);
                error("");
              }}
            >
              {states[k]}
            </button>
          ))}
        </div>
      ) : (
        <p>
          选择一个方向，比较范围内最早与最近两个日期的已确认记忆。记录只呈现当时的想法。
        </p>
      )}
      <div className="browse-bar">
        <FilterText
          value={q}
          set={search}
          label={compare ? "缩小到同一件事，如读书" : "查找记忆或原文依据"}
        />
        <select
          aria-label="记忆类别"
          value={kind}
          onChange={(e) => choose(e.target.value)}
        >
          {!compare && <option value="">全部类别</option>}
          {Object.entries(labels).map(([key, v]) => (
            <option key={key} value={key}>
              {v}
            </option>
          ))}
        </select>
        <button aria-expanded={filters} onClick={() => toggle(!filters)}>
          <SlidersHorizontal size={15} />
          日期{start || end ? " · 已筛选" : ""}
        </button>
      </div>
      {filters && <DateRange {...{ start, end, from, to }} />}
      {err && (
        <p role="alert">
          {err}{" "}
          <button
            onClick={() => {
              error("");
              update((n) => n + 1);
            }}
          >
            重新读取
          </button>
        </p>
      )}
      {status ||
        (!items.length && (
          <p className="quiet">
            {compare
              ? "至少需要两个不同日期的已确认记忆。可以换个类别，或放宽日期范围。"
              : q || kind || start || end
                ? "没有匹配的记忆，试试其他条件。"
                : "暂无" + states[state] + "记忆。"}
          </p>
        ))}
      <div className={compare ? "pair" : ""}>
        {items.map((f, i) => (
          <section
            key={f.id}
            className="memory-item"
            data-state={f.confirmation_status}
          >
            <small>
              {compare ? (i ? "最近 · " : "最早 · ") : ""}
              <time>{f.record_date}</time>　
              <b>{labels[f.fact_type] || "记忆"}</b> · {provenance(f)}
              {f.user_corrected ? " · 你曾修正" : ""}
            </small>
            <h3>{f.fact_content}</h3>
            <blockquote>
              {evidence(f)}：「{f.source_quote}」
            </blockquote>
            <div className="item-actions">
              <button onClick={() => open(f.record_id, f.id)}>
                查看原文
                <ChevronRight size={14} />
              </button>
              {!compare && (
                <>
                  {f.confirmation_status !== "confirmed" && (
                    <button
                      disabled={busy}
                      onClick={() => review(f, "confirmed")}
                    >
                      确认
                    </button>
                  )}
                  <button onClick={() => open(f.record_id, f.id, true)}>
                    修改
                  </button>
                  {f.confirmation_status === "pending" && (
                    <button
                      disabled={busy}
                      onClick={() => review(f, "ignored")}
                    >
                      忽略
                    </button>
                  )}
                  {!["rejected", "ignored"].includes(f.confirmation_status) ? (
                    <button
                      disabled={busy}
                      onClick={() => review(f, "rejected")}
                    >
                      拒绝
                    </button>
                  ) : (
                    <button
                      disabled={busy}
                      onClick={() => review(f, "pending")}
                    >
                      恢复待确认
                    </button>
                  )}
                </>
              )}
            </div>
          </section>
        ))}
      </div>
      {compare && items.length === 2 && (
        <p className="reflection">
          重读这两段经历，哪些想法仍然重要？哪些地方，你现在会有不同的选择？
        </p>
      )}
      {pager}
    </section>
  );
}
