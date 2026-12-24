"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../app/api";
import type { Suggestions } from "../../lib/types";

const EMPTY: Suggestions = { tags: [], places: [], emotions: [] };

/** Recent tags, places and emotions for this account (GET /suggestions). Loads once when `enabled`. */
export function useSuggestions(enabled: boolean) {
  const [data, setData] = useState<Suggestions>(EMPTY);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    api<Suggestions>("/suggestions")
      .then((d) => live && setData(d))
      .catch(() => {
        // Suggestions are optional; the panels still accept typed values.
      });
    return () => {
      live = false;
    };
  }, [enabled]);
  const suggestTags = useCallback(
    (q: string) => api<Suggestions>("/suggestions?q=" + encodeURIComponent(q)).then((d) => d.tags.map((t) => t.name)),
    [],
  );
  return { ...data, suggestTags };
}
