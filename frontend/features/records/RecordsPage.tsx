"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Fragment, useEffect, useMemo, useState } from "react";
import { Button, EmptyState, FilterBar, Loading, Segmented, type Chip, type Facet } from "../../ui";
import { dateIn, localZone, md } from "../../lib/time";
import { WEATHER_LABEL } from "../context/labels";
import { useSuggestions } from "../context/useSuggestions";
import { DateFilter, PlaceFilter, TagFilter, WeatherFilter, WordFilter } from "./FilterPanels";
import { MonthCalendar } from "./MonthCalendar";
import { RecordRow } from "./RecordRow";
import { isFiltered, readFilters, writeFilters, type Filters } from "./query";
import { useRecordList } from "./useRecordList";
import { rememberList } from "./cache";
import styles from "./Records.module.css";

const CN_DIGIT = "〇一二三四五六七八九";
const MONTHS = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"];
const monthMark = (d: string) => `${d.slice(0, 4).replace(/\d/g, (c) => CN_DIGIT[+c])} · ${MONTHS[+d.slice(5, 7)]}月`;

/** 时光记录: filters in the URL, list or calendar, load more. */
export function RecordsPage() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const key = params.toString();
  const filters = useMemo(() => readFilters(new URLSearchParams(key)), [key]);
  const today = dateIn(new Date(), localZone());
  const s = useSuggestions(true);
  const [q, setQ] = useState(filters.q);

  const go = (next: Partial<Filters>) => router.replace(path + writeFilters({ ...filters, ...next }), { scroll: false });
  // Typing updates the URL after a short pause so each keystroke is not a request.
  useEffect(() => setQ(filters.q), [filters.q]);
  useEffect(() => {
    if (q === filters.q) return;
    const t = setTimeout(() => go({ q }), 300);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const listKey = writeFilters({ ...filters, view: "list", month: "" });
  useEffect(() => rememberList(path + writeFilters(filters)), [path, filters]);
  const list = useRecordList(listKey, filters);

  const facets: Facet[] = [
    { key: "tag", label: "标签", count: filters.tags.length, panel: () => <TagFilter value={filters.tags} onChange={(tags) => go({ tags })} s={s} suggest={s.suggestTags} /> },
    {
      key: "emo",
      label: "情绪",
      count: filters.emotions.length,
      panel: () => <WordFilter words={s.emotions.filter((e) => e.count > 0).map((e) => e.name)} value={filters.emotions} onChange={(emotions) => go({ emotions })} empty="还没有记录过情绪。" />,
    },
    { key: "weather", label: "天气", count: filters.weather ? 1 : 0, panel: (close) => <WeatherFilter value={filters.weather} onChange={(weather) => { go({ weather }); close(); }} /> },
    { key: "place", label: "地点", count: filters.place ? 1 : 0, panel: (close) => <PlaceFilter value={filters.place} places={s.places.map((p) => p.name)} onChange={(place) => { go({ place }); close(); }} /> },
    { key: "date", label: "日期", count: filters.start || filters.end || filters.day ? 1 : 0, panel: () => <DateFilter start={filters.start} end={filters.end} today={today} onChange={(start, end) => go({ start, end, day: "" })} /> },
  ];
  const chips: Chip[] = [
    ...filters.tags.map((t) => ({ key: "t" + t, label: "#" + t, onRemove: () => go({ tags: filters.tags.filter((x) => x !== t) }) })),
    ...filters.emotions.map((e) => ({ key: "e" + e, label: e, onRemove: () => go({ emotions: filters.emotions.filter((x) => x !== e) }) })),
    ...(filters.weather ? [{ key: "w", label: WEATHER_LABEL[filters.weather], onRemove: () => go({ weather: null }) }] : []),
    ...(filters.place ? [{ key: "p", label: "在 " + filters.place, onRemove: () => go({ place: "" }) }] : []),
    ...(filters.start || filters.end
      ? [{ key: "d", label: `${filters.start ? md(filters.start) : "最早"} — ${filters.end ? md(filters.end) : "今天"}`, onRemove: () => go({ start: "", end: "" }) }]
      : []),
    ...(filters.day ? [{ key: "day", label: md(filters.day), onRemove: () => go({ day: "" }) }] : []),
  ];
  const filtered = isFiltered(filters);

  return (
    <section className="leaf">
      <div className={`spread ${styles.head}`}>
        <h1 className={styles.title}>时光记录</h1>
        <div>
          <p className={styles.lede}>按词、标签、情绪、天气、地点或日期，找回写过的那一刻。</p>
          <FilterBar
            search={q}
            onSearch={setQ}
            searchLabel="搜索正文"
            placeholder="找一句写过的话"
            facets={facets}
            chips={chips}
            onClear={() => go({ q: "", tags: [], emotions: [], weather: null, place: "", start: "", end: "", day: "" })}
            extra={
              <span className={styles.viewSwitch}>
                <Segmented
                  label="视图"
                  value={filters.view}
                  onChange={(view) => go({ view, month: view === "calendar" ? filters.month || (filters.day || today).slice(0, 7) : "" })}
                  options={[
                    { value: "list", label: "列表" },
                    { value: "calendar", label: "日历" },
                  ]}
                />
              </span>
            }
          />
        </div>
      </div>

      {filters.view === "calendar" && (
        <div className={`spread ${styles.calWrap}`}>
          <div />
          <MonthCalendar month={filters.month || today.slice(0, 7)} filters={filters} today={today} onMonth={(month) => go({ month })} onDay={(day) => go({ day, view: "list", month: "" })} />
        </div>
      )}

      {filters.view === "list" && (
        <div aria-busy={list.loading}>
          {list.items.map((r, i) => {
            const prev = list.items[i - 1];
            const newMonth = !prev || prev.record_date.slice(0, 7) !== r.record_date.slice(0, 7);
            return (
              <Fragment key={r.id}>
                {newMonth && (
                  <div className={`spread ${styles.monthRow}`}>
                    <div className={styles.monthMark}>{monthMark(r.record_date)}</div>
                  </div>
                )}
                <RecordRow r={r} />
              </Fragment>
            );
          })}
          <div className="spread">
            <div />
            <div>
              {list.loading && <Loading label={list.items.length ? "正在加载更多…" : "正在打开…"} />}
              {list.error && (
                <p className={styles.error} role="alert">
                  {list.error}
                  <Button size="s" variant="quiet" onClick={list.retry}>
                    重试
                  </Button>
                </p>
              )}
              {!list.loading && !list.error && list.more && (
                <Button onClick={list.loadMore} className={styles.more}>
                  继续加载
                </Button>
              )}
              {!list.loading && !list.error && !list.items.length &&
                (filtered ? (
                  <EmptyState icon="search" title="没有找到符合条件的记录" action={<Button size="s" onClick={() => go({ q: "", tags: [], emotions: [], weather: null, place: "", start: "", end: "", day: "" })}>清除筛选</Button>}>
                    换个词，或者去掉一两个条件试试。
                  </EmptyState>
                ) : (
                  <EmptyState icon="pen" title="还没有记录" action={<Button size="s" onClick={() => router.push("/")}>写下此刻</Button>}>
                    写下的每一段都会按时间收在这里。
                  </EmptyState>
                ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
