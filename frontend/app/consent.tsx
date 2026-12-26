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
  preview: Record<string, unknown>;
};

let active: { info: ConsentInfo; local: string } | null = null;
let settle: ((ok: boolean) => void) | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());

/** Rendered once at the app root; short, natural copy in the existing style. */
export function ConsentDialog() {
  const [, tick] = useState(0);
  const [mounted, setMounted] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    listeners.add(f);
    setMounted(true);
    return () => { listeners.delete(f); };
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
  const { info, local } = active || { info: null, local: "" };
  const finish = (ok: boolean) => {
    active = null;
    notify();
    const done = settle;
    settle = null;
    done?.(ok);
  };
  return createPortal(
    <dialog className="consent-overlay" ref={ref} aria-label="确认发送到外部模型">
      {info && (<div className="consent-card" role="dialog" aria-modal="true">
        <h2>要发送到外部模型吗？</h2>
        <p className="consent-lead">这一步会把下面的内容发给第三方服务。原文和附件仍会保存在拾光里。</p>
        <dl className="consent-list">
          <div><dt>接收服务商</dt><dd>{info.provider}</dd></div>
          <div><dt>发送目的</dt><dd>{info.purpose}</dd></div>
          <div><dt>数据类型</dt><dd>{info.data_types.join("、") || "仅本次输入"}</dd></div>
          <div><dt>历史片段范围</dt><dd>{info.history_scope}</dd></div>
        </dl>
        <details>
          <summary>查看本次拟发送的内容</summary>
          <pre className="consent-preview">{local || "（本次没有可预览的文字内容）"}</pre>
        </details>
        <p className="consent-note">本次确认只对这一次发送有效；切换服务商或扩大范围会再次询问。</p>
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
 * Cancelling still runs the request (so text/attachments are saved) but carries
 * no grant, and the backend then refuses to make any external model call.
 */
export async function withConsent<T>(
  meta: Record<string, unknown>,
  localPreview: string,
  run: (token?: string) => Promise<T>,
): Promise<T> {
  const mode = await api<{ provider: string }>("/mode");
  if (mode.provider === "mock") return run();
  const info = await api<ConsentInfo>("/consent/preview", meta);
  if (!info.required) return run();
  const ok = await new Promise<boolean>((r) => {
    active = { info, local: localPreview.slice(0, 800) };
    settle = r;
    notify();
  });
  if (!ok) return run(); // cancel: keep saving, but no grant is attached
  const granted = await api<{ token: string }>("/consent", {
    descriptor: info.descriptor,
    preview: info.preview,
  });
  return run(granted.token);
}
