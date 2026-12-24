"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "../../app/api";
import type { AiTask, Preview } from "./types";

export type AiBody = { task: AiTask; nodes?: string[]; question: string; timezone: string };

/** What went wrong with the last step; `stale` means the materials changed and must be previewed again. */
export type AiError = { text: string; kind: "stale" | "busy" | "fail" | "preview" };

const STALE = ["资料已变化", "资料在生成期间有变化"];

/**
 * Preview → confirm → run, the only way the UI reaches POST /ai/run.
 * Nothing is sent before confirm(); a synchronous ref makes repeated clicks one request;
 * changing the body drops the open preview so the user always confirms what is actually sent.
 */
export function useAiFlow<R>(body: AiBody) {
  const sig = JSON.stringify(body);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [phase, setPhase] = useState<"idle" | "previewing" | "confirm" | "running">("idle");
  const [error, setError] = useState<AiError | null>(null);
  const inFlight = useRef(false);
  const live = useRef(sig);

  useEffect(() => {
    live.current = sig;
    setPreview(null);
    setPhase("idle");
    setError(null);
  }, [sig]);

  const open = useCallback(async () => {
    if (inFlight.current) return null;
    setPhase("previewing");
    setError(null);
    try {
      const p = await api<Preview>("/ai/preview", JSON.parse(sig));
      if (live.current !== sig) return null;
      setPreview(p);
      setPhase("confirm");
      return p;
    } catch (e) {
      setPhase("idle");
      setError({ text: (e as Error).message, kind: "preview" });
      return null;
    }
  }, [sig]);

  const cancel = useCallback(() => {
    setPreview(null);
    setPhase("idle");
    setError(null);
  }, []);

  /** Sends exactly what the open preview listed. Returns the result, or null on failure. */
  const confirm = useCallback(
    async (p: Preview | null = preview): Promise<R | null> => {
      if (!p || inFlight.current) return null;
      inFlight.current = true;
      setPhase("running");
      setError(null);
      try {
        const r = await api<R>("/ai/run", { ...JSON.parse(sig), key: p.key });
        setPhase("idle");
        setPreview(null);
        return r;
      } catch (e) {
        const err = e as ApiError;
        if (err.status === 409 && STALE.some((s) => err.message.includes(s))) {
          setPreview(null);
          setPhase("idle");
          setError({ text: "原文在预览之后有了变化，需要重新查看将发送的内容再确认。", kind: "stale" });
        } else if (err.status === 409) {
          setPhase("confirm");
          setError({ text: err.message, kind: "busy" });
        } else {
          // Keep the preview so 重试 resends the same confirmed materials.
          setPhase("confirm");
          setError({ text: err.message, kind: "fail" });
        }
        return null;
      } finally {
        inFlight.current = false;
      }
    },
    [preview, sig],
  );

  return { preview, phase, error, open, cancel, confirm, setError };
}
