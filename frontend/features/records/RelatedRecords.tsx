"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "../../app/api";
import { md } from "../../lib/time";
import type { Discovery, Evidence } from "../../lib/types";
import { Button, Loading } from "../../ui";
import styles from "./RecordView.module.css";

/** Plain-language basis for a suggested connection, built only from the evidence the server computed. */
export function basis(e: Evidence) {
  const parts: string[] = [];
  if (e.tags.length) parts.push("共同标签 " + e.tags.map((t) => "#" + t).join(" "));
  if (e.terms.length) parts.push("都写到 " + e.terms.slice(0, 3).map((t) => `“${t}”`).join("、"));
  if (e.memories.length) parts.push("都关联你认可的“" + e.memories[0] + "”");
  if (e.same_day) parts.push("同一天");
  return parts.join(" · ");
}

/** System-found related records and ideas for one record, each with its basis (POST /explore/discover). */
export function RelatedRecords({ recordId, version }: { recordId: string; version: string }) {
  const [data, setData] = useState<Discovery | null>(null);
  const [error, setError] = useState("");
  const [n, reload] = useState(0);
  useEffect(() => {
    const ctl = new AbortController();
    setError("");
    api<Discovery>("/explore/discover", { node: "r:" + recordId, limit: 5 }, "POST", ctl.signal)
      .then(setData)
      .catch((e) => !ctl.signal.aborted && setError(e.message));
    return () => ctl.abort();
  }, [recordId, version, n]);
  return (
    <section className={styles.block} aria-labelledby="related-h">
      <h2 id="related-h" className={styles.blockTitle}>
        相关记录 · 系统发现，依据可查
      </h2>
      {error ? (
        <p className="hint" role="alert">
          {error} <Button size="s" variant="quiet" onClick={() => reload((x) => x + 1)}>重试</Button>
        </p>
      ) : !data ? (
        <Loading />
      ) : !data.items.length ? (
        <p className="hint">{data.message || "暂时没有发现足够明确的联系。"}</p>
      ) : (
        data.items.map(({ b, evidence }) => (
          <Link key={b.node} href={b.kind === "record" ? `/records/${b.id}` : `/ideas/${b.id}`} className={styles.pull}>
            <p>{b.excerpt}</p>
            <span className={`${styles.pullMeta} num`}>
              {md(b.date)}
              {b.kind === "idea" ? " · 点子" : ""} · {basis(evidence) || "内容相近"}
            </span>
          </Link>
        ))
      )}
    </section>
  );
}
