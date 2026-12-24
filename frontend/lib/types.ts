/** Shapes returned by the 拾光 backend (see docs/API.md). */
export const WEATHER_KEYS = ["sunny", "cloudy", "overcast", "rain", "snow", "fog", "other"] as const;
export type Weather = (typeof WEATHER_KEYS)[number];

export type Emotion = { name: string; intensity: number | null };

/** Context fields shared by records and ideas. */
export type Context = {
  place_name: string | null;
  place_lat: number | null;
  place_lng: number | null;
  weather: Weather | null;
  temperature: number | null;
  emotions: Emotion[];
  tags: string[];
  occurred_at: string | null;
  timezone: string | null;
};

export type JournalRecord = Context & {
  id: string;
  user_id: string;
  content: string;
  record_date: string;
  created_at: string;
  updated_at: string;
  version: string;
};

export type Fact = {
  id: string;
  fact_type: string;
  fact_content: string;
  source_quote: string;
  confirmation_status: "pending" | "confirmed" | "rejected";
  user_corrected: boolean;
};

export type RecordDetail = { record: JournalRecord; facts: Fact[]; related: JournalRecord[] };

export type Page<T> = { items: T[]; more: boolean; days?: Record<string, number> };

export type Suggestions = {
  tags: { id: string; name: string; count: number; last_used: string | null }[];
  places: { name: string; count: number; last_used: string | null; lat: number | null; lng: number | null }[];
  emotions: { name: string; count: number; last_used: string | null }[];
};

export type NodeSummary = { node: string; kind: "record" | "idea"; id: string; date: string; excerpt: string; tags: string[] };
export type Evidence = {
  terms: string[];
  tags: string[];
  memories: string[];
  similarity: number | null;
  same_day: boolean;
  quotes: Record<string, string | null>;
};
export type Discovery = { items: { a: NodeSummary; b: NodeSummary; score: number; evidence: Evidence }[]; message: string };

export const EMPTY_CONTEXT: Context = {
  place_name: null,
  place_lat: null,
  place_lng: null,
  weather: null,
  temperature: null,
  emotions: [],
  tags: [],
  occurred_at: null,
  timezone: null,
};
