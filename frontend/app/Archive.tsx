import { useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, List } from "lucide-react";
import { today, type Entry } from "./api";
import { DateRange, FilterText, useBrowse } from "./Browse";

export function Archive({
  open,
  revision,
}: {
  open: (id: string) => void;
  revision: number;
}) {
  const [calendar, toggle] = useState(false),
    [q, search] = useState(""),
    [start, from] = useState(""),
    [end, to] = useState(""),
    [day, pick] = useState("");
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
  return (
    <>
      <div className="page-title">
        <h1>我的记录</h1>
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
            {q || start || end || calendar
              ? "这个范围内没有匹配的记录，试试其他日期或词语。"
              : "写下的第一条记录，会出现在这里。"}
          </p>
        ))}
      <div className="timeline">
        {items.map((r, i) => (
          <div key={r.id}>
            {items[i - 1]?.record_date !== r.record_date && (
              <time dateTime={r.record_date}>
                {r.record_date === now ? "今天 · " : ""}
                {r.record_date}
              </time>
            )}
            <button className="row" onClick={() => open(r.id)}>
              <span className="line-clamp-3">{r.content}</span>
              <ChevronRight size={16} />
            </button>
          </div>
        ))}
      </div>
      {pager}
    </>
  );
}
