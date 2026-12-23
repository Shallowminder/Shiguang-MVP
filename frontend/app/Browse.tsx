import { useEffect, useState } from "react";
import { api } from "./api";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";

type Result<T> = { items: T[]; more: boolean; days?: Record<string, number> };
export function useBrowse<T>(
  path: string,
  filter: object,
  revision: number,
  size: number,
) {
  const key = JSON.stringify(filter);
  const [index, turn] = useState(0);
  const [result, set] = useState<Result<T>>();
  const [err, error] = useState("");
  const [waiting, wait] = useState(true);
  const [retry, reload] = useState(0);
  useEffect(() => {
    turn(0);
  }, [key]);
  useEffect(() => {
    const c = new AbortController();
    wait(true);
    error("");
    const timer = setTimeout(async () => {
      try {
        const data = await api<Result<T>>(
          path,
          { ...JSON.parse(key), offset: index * size },
          "POST",
          c.signal,
        );
        if (c.signal.aborted) return;
        if (!data.items.length && index > 0) turn(index - 1);
        else set(data);
      } catch (e) {
        if (!c.signal.aborted) {
          error((e as Error).message);
          set(undefined);
        }
      } finally {
        if (!c.signal.aborted) wait(false);
      }
    }, 180);
    return () => {
      c.abort();
      clearTimeout(timer);
    };
  }, [path, key, index, revision, size, retry]);
  const status = waiting ? (
    <p role="status" className="quiet">
      正在读取…
    </p>
  ) : err ? (
    <p role="alert">
      {err} <button onClick={() => reload((n) => n + 1)}>重试</button>
    </p>
  ) : null;
  function go(n: number) {
    turn(n);
    window.scrollTo(0, 0);
  }
  const pager =
    !status && (index > 0 || result?.more) ? (
      <div className="pager">
        <button disabled={!index} onClick={() => go(index - 1)}>
          <ChevronLeft size={16} />
          上一页
        </button>
        <small>第 {index + 1} 页</small>
        <button disabled={!result?.more} onClick={() => go(index + 1)}>
          下一页
          <ChevronRight size={16} />
        </button>
      </div>
    ) : null;
  return {
    items: status ? [] : result?.items || [],
    days: result?.days || {},
    status,
    pager,
  };
}

export function FilterText({
  value,
  set,
  label,
}: {
  value: string;
  set: (q: string) => void;
  label: string;
}) {
  return (
    <div className="filter-text">
      <Search size={17} />
      <input
        aria-label={label}
        placeholder={label}
        maxLength={400}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
      {value && (
        <button aria-label="清空关键词" onClick={() => set("")}>
          <X size={16} />
        </button>
      )}
    </div>
  );
}

export function DateRange({
  start,
  end,
  from,
  to,
}: {
  start: string;
  end: string;
  from: (v: string) => void;
  to: (v: string) => void;
}) {
  return (
    <div className="range">
      <input
        type="date"
        aria-label="开始日期"
        value={start}
        max={end}
        onChange={(e) => from(e.target.value)}
      />
      <span>至</span>
      <input
        type="date"
        aria-label="结束日期"
        value={end}
        min={start}
        onChange={(e) => to(e.target.value)}
      />
      {(start || end) && (
        <button
          aria-label="清除日期"
          onClick={() => {
            from("");
            to("");
          }}
        >
          <X size={16} />
        </button>
      )}
    </div>
  );
}
