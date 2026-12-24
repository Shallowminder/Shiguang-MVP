/** User-facing words for context values. */
import type { Context, Weather } from "../../lib/types";

export const WEATHER_LABEL: Record<Weather, string> = {
  sunny: "晴",
  cloudy: "多云",
  overcast: "阴",
  rain: "雨",
  snow: "雪",
  fog: "雾",
  other: "其他",
};

/** "8°", "−1°" (a real minus sign). */
export function temp(t: number | null) {
  if (t === null || t === undefined) return "";
  const n = Math.round(t * 10) / 10;
  return (n < 0 ? "−" + Math.abs(n) : String(n)) + "°";
}

/** Parses "−3", "-3", "3.5", "３" etc. Returns null for empty, NaN for invalid. */
export function parseTemp(raw: string): number | null {
  const s = raw.normalize("NFKC").replace(/[−–]/g, "-").replace(/[°℃\s]/g, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= -90 && n <= 70 ? n : NaN;
}

export const FACT_LABEL: Record<string, string> = {
  event: "事件",
  person: "人物",
  emotion: "感受",
  activity: "活动",
  topic: "话题",
  goal: "目标",
  location: "地点",
};

export function emptyContext(c: Context) {
  return !c.place_name && !c.weather && c.temperature === null && !c.emotions.length && !c.tags.length;
}
