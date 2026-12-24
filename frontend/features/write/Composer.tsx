"use client";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, ConfirmDialog, Icon, Select, useToast } from "../../ui";
import { cnMonth, dateIn, localZone, md, timeIn, weekday } from "../../lib/time";
import { ContextSentence } from "../context/ContextSentence";
import { hasContext } from "./drafts";
import { useWrite } from "./WriteStore";
import styles from "./Composer.module.css";

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** 写下此刻: only the page, a context sentence and one button. Saving stays on the page. */
export function Composer() {
  const w = useWrite();
  const toast = useToast();
  const now = useClock();
  const zone = localZone();
  const today = dateIn(now, zone);
  const area = useRef<HTMLTextAreaElement>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const { draft } = w;

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, [draft.content]);
  useEffect(() => {
    if (w.ready) area.current?.focus({ preventScroll: true });
  }, [w.ready]);
  useEffect(() => {
    document.body.classList.toggle("typing", !!draft.content);
    return () => document.body.classList.remove("typing");
  }, [draft.content]);

  async function save() {
    const ok = await w.submit();
    if (ok) area.current?.focus();
    else if (draft.content.trim())
      toast({
        text: "这次没有保存成功，内容还在。",
        tone: "error",
        action: { label: "重试", onClick: save },
      });
  }
  const dirty = !!draft.content || hasContext(draft.ctx);

  return (
    <section className={`spread ${styles.page}`}>
      <div className={`${styles.dateblock} num`} aria-label={`今天 ${md(today)} ${weekday(today)}`}>
        <div className={styles.day}>{+today.slice(8)}</div>
        <div className={styles.month}>
          {cnMonth(today)} · {weekday(today).replace("周", "星期")}
        </div>
        <div className={styles.time}>{timeIn(now, zone)}</div>
      </div>
      <div>
        <textarea
          ref={area}
          className={styles.editor}
          value={draft.content}
          maxLength={12000}
          disabled={!w.ready || w.saving}
          placeholder="此刻，想记下什么？"
          aria-label="正文"
          rows={3}
          onChange={(e) => w.edit(e.target.value, draft.ctx)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
              e.preventDefault();
              save();
            }
          }}
        />
        <ContextSentence
          mode="compose"
          value={draft.ctx}
          date={draft.record_date}
          onChange={(ctx) => w.edit(draft.content, ctx)}
          onWhen={({ ctx, date }) => w.edit(draft.content, ctx, date)}
        />
        <div className={styles.actions}>
          <Button variant="primary" className={styles.save} onClick={save} disabled={!draft.content.trim()} loading={w.saving}>
            {w.saving ? "收下中" : "收 下"}
          </Button>
          <span className="hint">
            <span className={styles.kbd}>Ctrl / ⌘ + Enter　·　</span>
            情境都可以不填
            {draft.content.length > 11000 && <span className="num">　{draft.content.length} / 12000</span>}
          </span>
          {dirty && !w.saving && (
            <Button size="s" variant="quiet" className={styles.clear} onClick={() => setConfirmClear(true)}>
              清除草稿
            </Button>
          )}
        </div>
        <div className={styles.status} role="status">
          {w.savedId ? (
            <span className={styles.saved}>
              <Icon name="check" size={15} />
              已收进时光记录　
              <Link href={`/records/${w.savedId}`} className={styles.view}>
                查看
              </Link>
            </span>
          ) : w.error ? (
            <span className={styles.error}>
              <Icon name="info" size={15} />
              {w.error}
              <Button size="s" variant="quiet" onClick={save} disabled={w.saving}>
                重试
              </Button>
            </span>
          ) : w.warning || w.notice ? (
            <span>{w.warning || w.notice}</span>
          ) : null}
        </div>
        {w.others.length > 0 && (
          <div className={styles.drafts}>
            <Select
              label="其他草稿"
              placeholder={`其他草稿（${w.others.length}）`}
              value={null}
              options={w.others.map((d) => ({
                value: d.draft_id,
                label: `${d.record_date || "未定日期"} · ${d.content.slice(0, 16) || "只有情境"}`,
              }))}
              onChange={(id) => w.switchTo(id)}
            />
          </div>
        )}
      </div>
      <ConfirmDialog
        open={confirmClear}
        title="清除这份草稿？"
        body="已保存的记录不受影响。"
        confirmLabel="清除"
        danger
        onCancel={() => setConfirmClear(false)}
        onConfirm={() => {
          setConfirmClear(false);
          w.discard();
          area.current?.focus();
        }}
      />
    </section>
  );
}
