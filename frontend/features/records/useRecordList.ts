"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../app/api";
import type { JournalRecord, Page } from "../../lib/types";
import { archiveBody, type Filters } from "./query";
import { readList, writeList, type ListState } from "./cache";

type State = ListState & { loading: boolean; error: string };

/**
 * Loads POST /archive pages for the filters. Stale requests are aborted; loaded pages and
 * scroll position are cached by `key` so coming back from a record restores the list.
 */
export function useRecordList(key: string, filters: Filters) {
  const [state, setState] = useState<State>(() => {
    const c = readList(key);
    return c ? { ...c, loading: false, error: "" } : { items: [], more: false, days: {}, scrollY: 0, loading: true, error: "" };
  });
  const live = useRef<AbortController | null>(null);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const stateRef = useRef(state);
  stateRef.current = state;
  // Tracked while scrolling: by the time the unmount cleanup runs, navigation may already have reset scrollY.
  const scrollRef = useRef(0);
  useEffect(() => {
    const onScroll = () => {
      scrollRef.current = scrollY;
    };
    addEventListener("scroll", onScroll, { passive: true });
    return () => removeEventListener("scroll", onScroll);
  }, []);

  const fetchPage = useCallback(
    async (offset: number) => {
      live.current?.abort();
      const ctl = new AbortController();
      live.current = ctl;
      setState((s) => ({ ...s, loading: true, error: "" }));
      try {
        const page = await api<Page<JournalRecord>>("/archive", archiveBody(filtersRef.current, offset), "POST", ctl.signal);
        setState((s) => {
          const items = offset ? [...s.items, ...page.items.filter((r) => !s.items.some((x) => x.id === r.id))] : page.items;
          const next = { items, more: page.more, days: {}, scrollY: offset ? s.scrollY : 0 };
          writeList(key, next);
          return { ...next, loading: false, error: "" };
        });
      } catch (e) {
        if (ctl.signal.aborted) return;
        setState((s) => ({ ...s, loading: false, error: (e as Error).message }));
      }
    },
    [key],
  );

  useEffect(() => {
    const c = readList(key);
    if (c) {
      setState({ ...c, loading: false, error: "" });
      requestAnimationFrame(() => scrollTo(0, c.scrollY));
    } else {
      // New filters: drop the previous results so they are never shown under the new filters.
      setState({ items: [], more: false, days: {}, scrollY: 0, loading: true, error: "" });
      fetchPage(0);
    }
    return () => {
      live.current?.abort();
      const s = stateRef.current;
      if (!s.loading && !s.error) writeList(key, { items: s.items, more: s.more, days: s.days, scrollY: scrollRef.current });
    };
  }, [key, fetchPage]);

  return {
    ...state,
    loadMore: () => fetchPage(stateRef.current.items.length),
    retry: () => fetchPage(stateRef.current.items.length ? stateRef.current.items.length : 0),
  };
}
