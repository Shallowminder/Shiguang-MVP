/** Building the create request and checking the server's answer. */
import { dateIn, localZone, timeIn, zonedIso } from "../../lib/time";
import type { JournalRecord } from "../../lib/types";
import { cleanTag } from "../../ui/TagInput";
import type { Draft, SubmitBody } from "./drafts";

/** Body for POST /records. "Now" is resolved here, once; record_date comes from the same instant and zone. */
export function buildBody(d: Draft, now = new Date()): SubmitBody {
  if (d.frozen) return d.frozen;
  if (d.legacy) return { draft_id: d.draft_id, content: d.content, record_date: d.record_date };
  const zone = d.ctx.timezone || localZone();
  // A draft with a day but no time (restored old draft, or "不记具体时间") stays date-only.
  if (!d.ctx.occurred_at && d.record_date)
    return { draft_id: d.draft_id, content: d.content, ...d.ctx, record_date: d.record_date, occurred_at: null, timezone: null };
  const occurred_at = d.ctx.occurred_at || zonedIso(dateIn(now, zone), timeIn(now, zone), zone);
  return {
    draft_id: d.draft_id,
    content: d.content,
    record_date: dateIn(new Date(occurred_at), zone),
    ...d.ctx,
    occurred_at,
    timezone: zone,
  };
}

const norm = (s: string | null | undefined) => (s || "").replace(/\s+/g, " ").trim().toLowerCase();
const set = (xs: string[]) => [...new Set(xs.map((x) => x.toLowerCase()))].sort().join("\n");

/** True when the stored record is what we sent, allowing for the server's normalisation. */
export function confirms(r: JournalRecord | undefined, b: SubmitBody) {
  if (!r?.id || r.content !== b.content || r.record_date !== b.record_date) return false;
  if (b.occurred_at && (!r.occurred_at || Date.parse(r.occurred_at) !== Date.parse(b.occurred_at))) return false;
  if (b.tags && set(r.tags) !== set(b.tags.map(cleanTag).filter(Boolean))) return false;
  if (b.emotions && set(r.emotions.map((e) => norm(e.name))) !== set(b.emotions.map((e) => norm(e.name)))) return false;
  if ("weather" in b && (r.weather || null) !== (b.weather || null)) return false;
  if ("place_name" in b && norm(r.place_name) !== norm(b.place_name)) return false;
  return true;
}
