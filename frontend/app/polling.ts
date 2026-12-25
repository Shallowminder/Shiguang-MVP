// [SG-01] Bounded polling policy for record detail processing.
// All values are client-side budgets; no background job is started by polling.
export const POLL_INTERVALS_MS = [1600, 3200, 6400, 8000] as const;
export const POLL_BUDGET_MS = 60_000;
export const REQUEST_TIMEOUT_MS = 10_000;

export type PendingState = {
  record?: { processing_status?: string };
  attachments?: { status?: string }[];
};

export function hasPendingProcessing(data?: PendingState): boolean {
  return (
    data?.record?.processing_status === "pending" ||
    !!data?.attachments?.some((f) => f.status === "pending")
  );
}

export function pollDelay(attempt: number): number {
  return POLL_INTERVALS_MS[
    Math.min(Math.max(attempt, 0), POLL_INTERVALS_MS.length - 1)
  ];
}

/** Returns the next delay in ms, or null once the 60s budget is exhausted. */
export function nextPollDelay(elapsedMs: number, attempt: number): number | null {
  const delay = pollDelay(attempt);
  return elapsedMs + delay > POLL_BUDGET_MS ? null : delay;
}
