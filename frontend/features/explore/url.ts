/**
 * Everything /explore shows is in the address, so refresh, back and links from a record keep it.
 *   ids     selected nodes, comma separated (r:<id>, i:<id>), at most 40
 *   q       the user's own question
 *   view    "pick" opens the chooser; without it a selection is read as the four-layer essay
 *   pk pq ptag pstart pend   chooser filters: kind, words, tags, date range
 */
export const MAX_NODES = 40;
const NODE = /^[ri]:[0-9a-f]{32}$/;

export type Kind = "record" | "idea";
export type ExploreState = {
  ids: string[];
  q: string;
  pick: boolean;
  pk: Kind;
  pq: string;
  ptags: string[];
  pstart: string;
  pend: string;
};

export function readExplore(p: URLSearchParams): ExploreState {
  const ids = (p.get("ids") || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => NODE.test(s));
  return {
    ids: [...new Set(ids)].slice(0, MAX_NODES),
    q: (p.get("q") || "").slice(0, 400),
    pick: p.get("view") === "pick",
    pk: p.get("pk") === "idea" ? "idea" : "record",
    pq: p.get("pq") || "",
    ptags: p.getAll("ptag"),
    pstart: p.get("pstart") || "",
    pend: p.get("pend") || "",
  };
}

export function writeExplore(s: ExploreState): string {
  const p = new URLSearchParams();
  if (s.ids.length) p.set("ids", s.ids.join(","));
  if (s.q.trim()) p.set("q", s.q);
  if (s.pick) {
    p.set("view", "pick");
    if (s.pk === "idea") p.set("pk", "idea");
    if (s.pq) p.set("pq", s.pq);
    s.ptags.forEach((t) => p.append("ptag", t));
    if (s.pstart) p.set("pstart", s.pstart);
    if (s.pend) p.set("pend", s.pend);
  }
  const qs = p.toString().replace(/%3A/gi, ":").replace(/%2C/gi, ",");
  return "/explore" + (qs ? "?" + qs : "");
}

/** A short stable key for storing per-selection drafts and results. */
export function selectionKey(ids: string[], q: string) {
  const text = [...ids].sort().join(",") + "|" + q.trim();
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36) + text.length.toString(36);
}
