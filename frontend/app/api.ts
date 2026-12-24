export type Entry = {
  id: string;
  version: string;
  record_date: string;
  content: string;
  processing_status: string;
  indexed_model: string | null;
  created_at: string;
};
export function today(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
}

/** Error thrown by api(); `status` is the HTTP status, 0 when the network failed. */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export const LOGIN_PATH = "/login";

let owner = "";
export function bindAccount(id: string) {
  owner = id;
}
export async function api<T = any>(
  path: string,
  data?: unknown,
  method = data === undefined ? "GET" : "POST",
  signal?: AbortSignal,
): Promise<T> {
  let r: Response;
  try {
    r = await fetch("/api" + path, {
      method,
      cache: "no-store",
      signal,
      headers: {
        "Content-Type": "application/json",
        "X-Journal": "1",
        ...(owner ? { "X-Journal-Owner": owner } : {}),
      },
      body: JSON.stringify(data),
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ApiError("网络连接中断，请检查网络后重试。", 0);
  }
  const v = await r.json().catch(() => undefined);
  if (!r.ok) {
    if (r.status === 401 && path === "/me") return null as T;
    if (r.status === 401 && path !== "/login" && path !== "/register")
      location.replace(LOGIN_PATH);
    throw new ApiError(
      v?.detail || "暂时无法连接拾光，请稍后重试。",
      r.status,
    );
  }
  if (v === undefined) throw new ApiError("未收到完整响应，请重试。", r.status);
  if (["/login", "/register", "/logout"].includes(path)) {
    try {
      localStorage.setItem("shiguang.authChanged", String(Date.now()));
    } catch {
      // Account-bound API requests still protect tabs without shared storage.
    }
  }
  return v;
}
