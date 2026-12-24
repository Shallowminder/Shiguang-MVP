import { useEffect, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { Inspector } from "./Inspector";
import { api, type Entry } from "./api";
import type { Extra } from "./entries";
import { excerpt } from "./markdown";

type Detail = { record: Entry & Extra & { markdown?: string } } & Extra;

// Only the selected record supplies context. Do not treat search hits as confirmed tags.
export function RecordContext({
  rows,
  lastRead,
  choose,
  open,
  revision,
}: {
  rows: Entry[];
  lastRead: string;
  choose: (id: string) => void;
  open: (id: string, heading?: number) => void;
  revision: number;
}) {
  const [detail, set] = useState<Detail>();
  const [error, fail] = useState("");
  const [tick, reload] = useState(0);
  const id = lastRead || rows[0]?.id;
  useEffect(() => {
    set(undefined);
    fail("");
    if (!id) return;
    const controller = new AbortController();
    api<Detail>("/records/" + id, undefined, "GET", controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) set(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(e.message);
      });
    return () => controller.abort();
  }, [id, revision, tick]);
  const data = detail?.record.id === id ? detail : undefined;
  const record = data?.record;
  const options =
    record && !rows.some((r) => r.id === record.id) ? [record, ...rows] : rows;
  return (
    <Inspector
      value={{
        ...record,
        record_date: record?.record_date || "",
        content: record?.markdown ? record.content : "",
        marks: data?.marks,
        attachments: data?.attachments,
      }}
      onJump={(i) => {
        if (record) open(record.id, i);
      }}
      context={
        <>
          <h3>{lastRead ? "所选记录" : "最近记录"}</h3>
          {options.length > 0 && (
            <select
              aria-label="辅助面板记录"
              value={id || ""}
              onChange={(e) => choose(e.target.value)}
            >
              {options.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.record_date.slice(5)} ·{" "}
                  {excerpt(r.content).title.slice(0, 22)}
                </option>
              ))}
            </select>
          )}
          {error ? (
            <p role="alert">
              {error}{" "}
              <button
                onClick={() => {
                  choose("");
                  reload((t) => t + 1);
                }}
              >
                重新选择
              </button>
            </p>
          ) : record ? (
            <button className="panel-link" onClick={() => open(record.id)}>
              打开原文 <ArrowUpRight size={14} />
            </button>
          ) : (
            <p>{id ? "正在读取…" : "暂无记录"}</p>
          )}
        </>
      }
    />
  );
}
