import { TagLibrary } from "./TagLibrary";
import { useEffect, useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  List,
  Plus,
} from "lucide-react";
import { excerpt } from "./markdown";
import Link from "next/link";
import { api, today, type Entry } from "./api";
import { DateRange, FilterText, useBrowse } from "./Browse";

export function Archive({
  open,
  revision,
  changed,
}: {
  changed: () => void;
  open: (id: string) => void;
  revision: number;
}) {
  const [calendar, toggle] = useState(false),
    [q, search] = useState(""),
    [start, from] = useState(""),
    [end, to] = useState(""),
    [day, pick] = useState("");
  const [eventDates, byEvent] = useState(false);
  const [ids, select] = useState<string[]>(() => {
      const tag = new URLSearchParams(window.location.search).get("tag");
      return tag && /^[a-f0-9]{32}$/.test(tag) ? [tag] : [];
    }),
    [recordType, filter] = useState("");
  const now = today();
  const [month, move] = useState(
    () => new Date(now.slice(0, 7) + "-01T12:00:00"),
  );
  const y = month.getFullYear(),
    m = month.getMonth();
  const prefix = y + "-" + String(m + 1).padStart(2, "0");
  const count = new Date(y, m + 1, 0).getDate();
  function go(n: number) {
    move(new Date(y, m + n, 1));
    pick("");
  }
  const { items, days, status, pager } = useBrowse<Entry>(
    "/archive",
    {
      q: q.trim(),
      tag_ids: ids,
      record_type: recordType,
      event_dates: !calendar && eventDates,
      ...(calendar
        ? {
            calendar: true,
            start: prefix + "-01",
            end: prefix + "-" + count,
            day: day || null,
          }
        : { start: start || null, end: end || null }),
    },
    revision,
    30,
  );
  const [labels, setLabels] = useState<Record<string, string[]>>({});
  const [tagError, setTagError] = useState("");
  const [tagRetry, retryTags] = useState(0);
  const idsKey = items.map((r) => r.id).join(",");
  useEffect(() => {
    const c = new AbortController();
    if (!idsKey) {
      setLabels({});
      setTagError("");
      return;
    }
    api<{ labels: Record<string, string[]> }>(
      "/archive/tags",
      { ids: idsKey.split(",") },
      "POST",
      c.signal,
    )
      .then((data) => {
        if (c.signal.aborted) return;
        setLabels(data.labels || {});
        setTagError("");
      })
      .catch((e) => {
        if (c.signal.aborted) return;
        setLabels({});
        setTagError((e as Error).message);
      });
    return () => c.abort();
  }, [idsKey, revision, tagRetry]);
  return (
    <>
      <div className="page-title">
        <h1>我的记录</h1>
        <Link className="archive-new" href="/?new=1">
          <Plus size={16} />
          新建记录
        </Link>
        <div className="segments">
          <button aria-pressed={!calendar} onClick={() => toggle(false)}>
            <List size={16} />
            时间轴
          </button>
          <button aria-pressed={calendar} onClick={() => toggle(true)}>
            <CalendarDays size={16} />
            日历
          </button>
        </div>
      </div>
      <div className="browse-bar">
        <FilterText label="搜索原文" value={q} set={search} />
        {!calendar && <DateRange {...{ start, end, from, to }} />}
      </div>
      <div className="archive-extra">
        <select
          aria-label="记录类型"
          value={recordType}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">全部记录</option>
          <option value="text">纯文字</option>
          <option value="image">含图片</option>
          <option value="audio">含录音</option>
        </select>
        {!calendar && (
          <select
            aria-label="筛选时间依据"
            value={eventDates ? "event" : "record"}
            onChange={(e) => byEvent(e.target.value === "event")}
          >
            <option value="record">记录日期</option>
            <option value="event">事件时间</option>
          </select>
        )}
        <TagLibrary
          revision={revision}
          ids={ids}
          select={select}
          changed={changed}
        />
      </div>
      {calendar && (
        <section className="month" aria-label="按月浏览">
          <div className="flex items-center justify-between">
            <button aria-label="上个月" onClick={() => go(-1)}>
              <ChevronLeft size={18} />
            </button>
            <strong>
              {y} 年 {m + 1} 月
            </strong>
            <button aria-label="下个月" onClick={() => go(1)}>
              <ChevronRight size={18} />
            </button>
          </div>
          <div className="month-grid">
            {Array.from("一二三四五六日", (v) => (
              <small key={v}>{v}</small>
            ))}
            {Array.from({ length: count }, (_, i) => {
              const date = prefix + "-" + String(i + 1).padStart(2, "0");
              return (
                <button
                  key={date}
                  style={
                    i === 0
                      ? { gridColumnStart: ((month.getDay() + 6) % 7) + 1 }
                      : undefined
                  }
                  className={!status && days[date] ? "marked" : ""}
                  aria-pressed={date === day}
                  aria-current={date === now ? "date" : undefined}
                  aria-label={date + "，" + (days[date] || 0) + " 条记录"}
                  onClick={() => pick(day === date ? "" : date)}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between">
            <small>金点表示有匹配的记录</small>
            <button
              onClick={() => {
                move(new Date(now.slice(0, 7) + "-01T12:00:00"));
                pick(now);
              }}
            >
              今天
            </button>
            {day && <button onClick={() => pick("")}>查看整月</button>}
          </div>
        </section>
      )}
      {status ||
        (!items.length && (
          <p className="quiet">
            {q ||
            start ||
            end ||
            calendar ||
            eventDates ||
            ids.length ||
            recordType
              ? "这个范围内没有匹配的记录，试试其他日期或词语。"
              : "写下的第一条记录，会出现在这里。"}
          </p>
        ))}
      {tagError && (
        <p role="alert">
          标签加载失败：{tagError}{" "}
          <button onClick={() => retryTags((n) => n + 1)}>重试标签</button>
        </p>
      )}
      <div className="timeline">
        {items.map((r) => (
          <RecordRow
            key={r.id + "." + r.version + "." + revision}
            record={r}
            labels={labels[r.id] || []}
            open={open}
          />
        ))}
      </div>
      {pager}
    </>
  );
}

// Labels arrive in one account-scoped batch for the visible rows.
function RecordRow({
  record: r,
  labels,
  open,
}: {
  record: Entry;
  labels: string[];
  open: (id: string) => void;
}) {
  const { title, summary } = excerpt(r.content);
  return (
    <div className="record-row">
      <div className="row-meta">
        <time dateTime={r.record_date}>
          {r.record_date === today() ? "今天 · " : ""}
          {r.record_date}
        </time>
        <small>
          {{
            pending: "整理中",
            ready: "已整理",
            partial: "部分完成",
            failed: "待重试",
          }[r.processing_status] || "已保存"}
        </small>
      </div>
      <button className="row" onClick={() => open(r.id)}>
        <span>
          <strong>{title}</strong>
          {summary && <span className="line-clamp-2">{summary}</span>}
        </span>
        <ChevronRight size={16} />
      </button>
      {!!labels.length && (
        <div className="row-labels">
          {labels.slice(0, 4).map((n) => (
            <span key={n}>#{n}</span>
          ))}
          {labels.length > 4 && <small>+{labels.length - 4}</small>}
        </div>
      )}
    </div>
  );
}
