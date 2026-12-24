/** Time helpers. All wall-clock maths happens in an explicit IANA time zone. */

export function localZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";
}

type Parts = { y: number; m: number; d: number; h: number; mi: number; wd: number };

export function partsIn(instant: Date | number, zone: string): Parts {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
  });
  const p = Object.fromEntries(f.formatToParts(new Date(instant)).map((x) => [x.type, x.value]));
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, wd };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Offset of `zone` from UTC at `instant`, in minutes. */
function offsetAt(instant: number, zone: string) {
  const p = partsIn(instant, zone);
  return (Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - Math.floor(instant / 60000) * 60000) / 60000;
}

/** ISO 8601 with the zone's offset for a wall-clock date ("YYYY-MM-DD") and time ("HH:MM"). */
export function zonedIso(date: string, time: string, zone: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let off = offsetAt(guess - offsetAt(guess, zone) * 60000, zone);
  const sign = off < 0 ? "-" : "+";
  off = Math.abs(off);
  return `${date}T${pad(h)}:${pad(mi)}:00${sign}${pad(Math.floor(off / 60))}:${pad(off % 60)}`;
}

export function dateIn(instant: Date | number, zone: string): string {
  const p = partsIn(instant, zone);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}
export function timeIn(instant: Date | number, zone: string): string {
  const p = partsIn(instant, zone);
  return `${pad(p.h)}:${pad(p.mi)}`;
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

const WEEK = "日一二三四五六";
const CN_MONTH = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"];

export function weekday(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return "周" + WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}
export function cnMonth(date: string): string {
  return CN_MONTH[+date.slice(5, 7)] + "月";
}
/** "12月17日" */
export function md(date: string): string {
  return `${+date.slice(5, 7)}月${+date.slice(8, 10)}日`;
}
/** "12月17日 16:30" for an ISO instant shown in the given zone. */
export function mdTime(iso: string, zone: string): string {
  return `${md(dateIn(new Date(iso), zone))} ${timeIn(new Date(iso), zone)}`;
}
