"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "./api";

export type ConsentInfo = {
  required: boolean;
  provider: string;
  purpose: string;
  data_types: string[];
  history_scope: string;
  descriptor: string;
  purposes: string[];
  display: {
    content: string;
    question: string;
    attachments: { id: string; kind: string; digest: string; recognize: boolean; bytes: number; transcript: string }[];
    history: { record_date: string; quote: string; facts: { content: string; confirmed: boolean }[] }[];
    text_service: string;
    media_service: string;
    purposes: string[];
  };
};

let active: { info: ConsentInfo; seq: number } | null = null;
let settle: ((ok: boolean) => void) | null = null;
let sequence = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());

/** Every exit path (Escape, cancel, unmount) resolves as a denial. */
function finish(ok: boolean) {
  if (!settle) return;
  active = null;
  notify();
  const done = settle;
  settle = null;
  done(ok);
}

const LIMIT = 400;
function Expandable({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  const long = text.length > LIMIT;
  return (
    <details className="consent-detail">
      <summary>{label}{long ? `（共 ${text.length} 字，可展开查看完整内容）` : ""}</summary>
      <pre className="consent-preview">{long && !open ? text.slice(0, LIMIT) + "…" : text}</pre>
      {long && (
        <button className="ghost consent-expand" onClick={() => setOpen((v) => !v)}>
          {open ? "收起全文" : "展开全文"}
        </button>
      )}
    </details>
  );
}

/** Rendered once at the app root; shows exactly what would leave the process. */
export function ConsentDialog() {
  const [, tick] = useState(0);
  const [mounted, setMounted] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    listeners.add(f);
    setMounted(true);
    return () => {
      listeners.delete(f);
      finish(false); // component unmount must not leave a pending wait
    };
  }, []);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    try {
      // showModal puts it in the top layer, above the entry-detail dialog.
      if (active && !d.open) d.showModal();
      else if (!active && d.open) d.close();
    } catch { /* dialog already closed */ }
  });
  if (!mounted) return null;
  const info = active?.info;
  const d = info?.display;
  return createPortal(
    <dialog
      className="consent-overlay"
      ref={ref}
      aria-label="确认发送到外部模型"
      onCancel={(e) => { e.preventDefault(); finish(false); }}
    >
      {info && d && (<div className="consent-card" role="dialog" aria-modal="true">
        <h2>要发送到外部模型吗？</h2>
        <p className="consent-lead">这一步会把下面列出的内容发给第三方服务。原文和附件仍会保存在拾光里。</p>
        <dl className="consent-list">
          <div><dt>正文模型</dt><dd>{d.text_service}</dd></div>
          <div><dt>附件识别服务</dt><dd>{d.media_service}</dd></div>
          <div><dt>发送目的</dt><dd>{info.purpose}：{d.purposes.join("、")}</dd></div>
          <div><dt>数据类型</dt><dd>{info.data_types.join("、") || "仅本次输入"}</dd></div>
          <div><dt>历史片段范围</dt><dd>{info.history_scope}</dd></div>
        </dl>
        <Expandable label="本次外发的正文" text={d.content} />
        {!!d.question && <Expandable label="本次发送的问题" text={d.question} />}
        {!!d.attachments.length && (
          <details className="consent-detail" open>
            <summary>本次外发的附件（{d.attachments.length} 个）</summary>
            <ul className="consent-items">
              {d.attachments.map((a) => (
                <li key={a.id}>
                  {a.kind} · 指纹 {a.digest} · {a.recognize ? "将用于识别" : "仅本地保存"}
                  {a.transcript ? ` · 转写：${a.transcript}` : ` · ${a.bytes} 字节`}
                </li>
              ))}
            </ul>
          </details>
        )}
        {!!d.history.length && (
          <details className="consent-detail" open>
            <summary>本次引用的历史片段与已确认记忆（{d.history.length} 条）</summary>
            <ul className="consent-items">
              {d.history.map((h, i) => (
                <li key={i}>
                  {h.record_date}：「{h.quote}」
                  {h.facts.length ? " · 已确认记忆：" + h.facts.map((f) => f.content).join("；") : " · 无已确认记忆"}
                </li>
              ))}
            </ul>
          </details>
        )}
        <p className="consent-note">本次确认只对这一次发送有效；内容、附件、记录版本、引用范围或服务商变化都会再次询问。</p>
        <div className="consent-actions">
          <button className="ghost" onClick={() => finish(false)}>取消</button>
          <button className="primary" onClick={() => finish(true)}>确认发送</button>
        </div>
      </div>
      )}
    </dialog>,
    document.body,
  );
}

/**
 * Real-provider operations pass through a visible confirmation first.
 * Cancelling (or any failed/exited confirmation) still runs the request so
 * text/attachments are saved, but carries no grant; the backend then refuses
 * to make any external model call and labels results as local.
 */
export async function withConsent<T>(
  meta: Record<string, unknown>,
  run: (token?: string) => Promise<T>,
): Promise<T> {
  const mode = await api<{ provider: string }>("/mode");
  if (mode.provider === "mock") return run();
  let info: ConsentInfo;
  try {
    info = await api<ConsentInfo>("/consent/preview", meta);
  } catch {
    return run(); // default deny, but keep saving locally
  }
  if (!info.required) return run();
  const seq = ++sequence;
  const ok = await new Promise<boolean>((r) => {
    active = { info, seq };
    settle = r;
    notify();
  }).catch(() => false);
  if (!ok || seq !== sequence) return run();
  let token: string;
  try {
    token = (await api<{ token: string }>("/consent", { descriptor: info.descriptor })).token;
  } catch {
    return run(); // scope changed or issue failed: never send externally
  }
  try {
    return await run(token);
  } catch (e) {
    // The request never completed: do not leave a live grant behind.
    try { await api("/consent/revoke", { token }); } catch { /* best effort */ }
    throw e;
  }
}
