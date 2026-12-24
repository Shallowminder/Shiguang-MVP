/**
 * Record filters live in the URL (?q=&tag=&tag=&emo=&weather=&place=&start=&end=&day=&view=&month=)
 * so back, refresh and sharing keep them. This module converts between URL and API body.
 */
import { WEATHER_KEYS, type Weather } from "../../lib/types";

export type Filters = {
  q: string;
  tags: string[];
  emotions: string[];
  weather: Weather | null;
  place: string;
  start: string;
  end: string;
  day: string;
  view: "list" | "calendar";
  month: string;
};

const isDate = (s: string | null) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

export function readFilters(p: URLSearchParams): Filters {
  const w = p.get("weather");
  return {
    q: p.get("q") || "",
    tags: p.getAll("tag").filter(Boolean),
    emotions: p.getAll("emo").filter(Boolean),
    weather: (WEATHER_KEYS as readonly string[]).includes(w || "") ? (w as Weather) : null,
    place: p.get("place") || "",
    start: isDate(p.get("start")) ? p.get("start")! : "",
    end: isDate(p.get("end")) ? p.get("end")! : "",
    day: isDate(p.get("day")) ? p.get("day")! : "",
    view: p.get("view") === "calendar" ? "calendar" : "list",
    month: /^\d{4}-\d{2}$/.test(p.get("month") || "") ? p.get("month")! : "",
  };
}

export function writeFilters(f: Filters): string {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  f.tags.forEach((t) => p.append("tag", t));
  f.emotions.forEach((e) => p.append("emo", e));
  if (f.weather) p.set("weather", f.weather);
  if (f.place) p.set("place", f.place);
  if (f.start) p.set("start", f.start);
  if (f.end) p.set("end", f.end);
  if (f.day) p.set("day", f.day);
  if (f.view === "calendar") p.set("view", "calendar");
  if (f.month) p.set("month", f.month);
  const s = p.toString();
  return s ? "?" + s : "";
}

/** Body for POST /archive (list part; view/month are UI only). A picked day is sent as a one-day range: the API has no day filter. */
export function archiveBody(f: Filters, offset = 0) {
  return {
    q: f.q.trim(),
    tags: f.tags,
    emotions: f.emotions,
    weather: f.weather,
    place: f.place || null,
    start: f.day || f.start || null,
    end: f.day || f.end || null,
    offset,
  };
}

export function isFiltered(f: Filters) {
  return !!(f.q.trim() || f.tags.length || f.emotions.length || f.weather || f.place || f.start || f.end || f.day);
}
