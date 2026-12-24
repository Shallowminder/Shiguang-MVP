"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ApiError, api } from "../../app/api";
import { cnMonth, dateIn, localZone, mdTime, timeIn, weekday, md } from "../../lib/time";
import type { RecordDetail } from "../../lib/types";
import { Button, ConfirmDialog, EmptyState, Icon, Loading, useToast } from "../../ui";
import { ContextLine } from "../context/ContextLine";
import { emptyContext } from "../context/labels";
import { invalidateRecords, listHref } from "./cache";
import { ExcerptDialog } from "./ExcerptDialog";
import { FactsSection } from "./FactsSection";
import { RecordEditor } from "./RecordEditor";
import { RelatedRecords } from "./RelatedRecords";
import styles from "./RecordView.module.css";

/** /records/[id]: the original, its context, actions, related records, accepted insights and folded clues. */
export function RecordView() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const [data, setData] = useState<RecordDetail | null>(null);
  const [error, setError] = useState<{ text: string; status: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [excerpt, setExcerpt] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(() => {
    const ctl = new AbortController();
    setError(null);
    api<RecordDetail>(`/records/${id}`, undefined, "GET", ctl.signal)
      .then(setData)
      .catch((e: ApiError) => !ctl.signal.aborted && setError({ text: e.message, status: e.status }));
    return () => ctl.abort();
  }, [id]);
  useEffect(load, [load]);

  async function remove() {
    setDeleting(true);
    try {
      await api(`/records/${id}`, undefined, "DELETE");
      invalidateRecords();
      setConfirmDelete(false);
      toast({ text: "这条记录已删除" });
      router.replace(listHref());
    } catch (e) {
      setDeleting(false);
      toast({ text: (e as Error).message, tone: "error", action: { label: "重试", onClick: remove } });
    }
  }

  const back = (
    <Link href={listHref()} className={styles.back}>
      <Icon name="back" size={15} />
      时光记录
    </Link>
  );
  if (error)
    return (
      <section className={`leaf spread ${styles.page}`}>
        <div className={styles.gutter}>{back}</div>
        {error.status === 404 ? (
          <EmptyState icon="info" title="找不到这条记录">它可能已经被删除了。</EmptyState>
        ) : (
          <EmptyState icon="info" title="暂时打不开这条记录" action={<Button size="s" onClick={load}>重试</Button>}>
            {error.text}
          </EmptyState>
        )}
      </section>
    );
  if (!data)
    return (
      <section className={`leaf spread ${styles.page}`}>
        <div className={styles.gutter}>{back}</div>
        <Loading />
      </section>
    );

  const r = data.record;
  const zone = r.timezone || localZone();
  const day = r.occurred_at ? dateIn(new Date(r.occurred_at), zone) : r.record_date;
  return (
    <section className={`leaf spread ${styles.page}`}>
      <div className={`${styles.gutter} num`}>
        {back}
        <div className={styles.d}>{+day.slice(8)}</div>
        <div className={styles.m}>
          {cnMonth(day)} · {weekday(day)}
        </div>
        {r.occurred_at && <div className={styles.t}>{timeIn(new Date(r.occurred_at), zone)}</div>}
      </div>
      <article>
        {editing ? (
          <RecordEditor
            record={r}
            onCancel={() => setEditing(false)}
            onSaved={(next) => {
              invalidateRecords();
              setEditing(false);
              setData({ ...data, record: next });
              toast({ text: "修改已保存" });
              load();
            }}
          />
        ) : (
          <>
            <p className={styles.content}>{r.content}</p>
            {!emptyContext(r) && <ContextLine value={r} className={styles.ctx} />}
            <p className={`${styles.times} num`}>
              发生在 {r.occurred_at ? mdTime(r.occurred_at, zone) : md(r.record_date)}
              {r.timezone && r.timezone !== localZone() ? `（${r.timezone}）` : ""}　·　记录于 {mdTime(r.created_at, localZone())}
            </p>
            <div className={styles.actions}>
              <Button size="s" variant="quiet" icon="pen" onClick={() => setEditing(true)}>
                编辑
              </Button>
              <Button size="s" variant="quiet" icon="quote" onClick={() => setExcerpt(true)}>
                摘一句到点子库
              </Button>
              <Link className={styles.actionLink} href={`/explore?ids=${encodeURIComponent("r:" + r.id)}`}>
                <Icon name="orbit" size={15} />
                以此开始探索
              </Link>
              <Button size="s" variant="danger" icon="trash" onClick={() => setConfirmDelete(true)} className={styles.delete}>
                删除
              </Button>
            </div>
          </>
        )}
        <RelatedRecords recordId={r.id} version={r.version} />
        <FactsSection recordId={r.id} facts={data.facts} onChange={(f) => setData((d) => d && { ...d, facts: d.facts.map((x) => (x.id === f.id ? f : x)) })} />
      </article>
      <ExcerptDialog open={excerpt} onClose={() => setExcerpt(false)} recordId={r.id} content={r.content} />
      <ConfirmDialog
        open={confirmDelete}
        title="删除这条记录？"
        body="删除后无法恢复。摘到点子库的句子会保留，但不再显示出处。"
        confirmLabel="删除"
        danger
        busy={deleting}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={remove}
      />
    </section>
  );
}
