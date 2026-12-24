/**
 * In-memory cache of loaded record-list pages, keyed by the URL query string, so that
 * returning from a record restores the list and scroll position. Cleared on any write.
 */
import type { JournalRecord } from "../../lib/types";

export type ListState = { items: JournalRecord[]; more: boolean; days: Record<string, number>; scrollY: number };

const pages = new Map<string, ListState>();

export function readList(key: string) {
  return pages.get(key);
}
export function writeList(key: string, state: ListState) {
  pages.set(key, state);
}
export function invalidateRecords() {
  pages.clear();
}

/** Last list URL (with filters), so "← 时光记录" returns to the same view. */
let lastList = "/records";
export function rememberList(href: string) {
  lastList = href;
}
export function listHref() {
  return lastList;
}
