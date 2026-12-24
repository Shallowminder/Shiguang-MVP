import { useEffect, useState } from "react";
import type { Pair, Source } from "./match";

// The prompt or distillation an idea grew from, and the records behind it.
export type Origin = { text: string; ids: string[] };
export type Idea = {
  id: string;
  text: string;
  sources: Source[];
  origins: Origin[];
  created: number;
};
export type Decision = Pair & {
  status: "confirmed" | "ignored";
  updated: number;
};
// `original` never changes. Corrections are appended to `revisions`.
export type Observation = {
  key: string;
  original: string;
  sources: Source[];
  created: number;
  revisions: { text: string; at: number }[];
};
export type ExploreState = {
  v: 1;
  ideas: Idea[];
  links: Decision[];
  observations: Observation[];
};

const PREFIX = "shiguang.explore.";
const CHANGED = "shiguang.explore.changed";
const empty: ExploreState = { v: 1, ideas: [], links: [], observations: [] };

function isSource(s: any): s is Source {
  return (
    typeof s?.id === "string" &&
    typeof s.date === "string" &&
    typeof s.quote === "string"
  );
}
function valid(s: any): s is ExploreState {
  return (
    s?.v === 1 &&
    Array.isArray(s.ideas) &&
    s.ideas.every(
      (i: any) =>
        typeof i?.id === "string" &&
        typeof i.text === "string" &&
        Array.isArray(i.sources) &&
        i.sources.every(isSource) &&
        Array.isArray(i.origins) &&
        i.origins.every(
          (o: any) => typeof o?.text === "string" && Array.isArray(o.ids),
        ),
    ) &&
    Array.isArray(s.links) &&
    s.links.every(
      (l: any) =>
        typeof l?.key === "string" &&
        ["confirmed", "ignored"].includes(l.status) &&
        isSource(l.a) &&
        isSource(l.b) &&
        Array.isArray(l.terms),
    ) &&
    Array.isArray(s.observations) &&
    s.observations.every(
      (o: any) =>
        typeof o?.key === "string" &&
        typeof o.original === "string" &&
        Array.isArray(o.sources) &&
        o.sources.every(isSource) &&
        Array.isArray(o.revisions) &&
        o.revisions.every((r: any) => typeof r?.text === "string"),
    )
  );
}

function read(owner: string): { state: ExploreState; error: string } {
  try {
    const raw = localStorage.getItem(PREFIX + owner);
    if (!raw) return { state: empty, error: "" };
    const state: unknown = JSON.parse(raw);
    if (valid(state)) return { state, error: "" };
  } catch {
    // Unreadable data is reported below and never overwritten.
  }
  return {
    state: empty,
    error: "无法读取此浏览器中的探索数据。为避免覆盖，本次更改不会保存。",
  };
}

/** Re-reads before writing, so another tab's changes survive. */
export function changeExplore(
  owner: string,
  fn: (state: ExploreState) => ExploreState,
): string {
  const { state, error } = read(owner);
  if (error) return error;
  try {
    localStorage.setItem(PREFIX + owner, JSON.stringify(fn(state)));
  } catch {
    return "浏览器无法保存探索数据，本次更改未保存。";
  }
  window.dispatchEvent(new Event(CHANGED));
  return "";
}

export function useExploreState(owner: string) {
  const [view, set] = useState(() => read(owner));
  useEffect(() => {
    const sync = () => set(read(owner));
    function foreign(e: StorageEvent) {
      if (e.key === null || e.key === PREFIX + owner) sync();
    }
    sync();
    window.addEventListener(CHANGED, sync);
    window.addEventListener("storage", foreign);
    return () => {
      window.removeEventListener(CHANGED, sync);
      window.removeEventListener("storage", foreign);
    };
  }, [owner]);
  return view;
}

/** A deleted record must not live on through saved excerpts. */
export function purgeRecord(owner: string, id: string): string {
  const clear = (s: Source): Source =>
    s.id === id ? { ...s, quote: "", gone: true } : s;
  return changeExplore(owner, (state) => ({
    ...state,
    links: state.links.filter((l) => l.a.id !== id && l.b.id !== id),
    ideas: state.ideas.map((i) => ({
      ...i,
      sources: i.sources.map(clear),
      origins: i.origins.filter((o) => !o.ids.includes(id)),
    })),
    observations: state.observations.map((o) =>
      o.key.split(":").includes(id)
        ? {
            ...o,
            original: "来源记录已删除，原观察已清除。",
            sources: o.sources.map(clear),
          }
        : o,
    ),
  }));
}

export function newId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
