export type Entry = {
  id: string;
  version: string;
  record_date: string;
  content: string;
  processing_status: string;
  indexed_model: string | null;
  created_at: string;
};
export const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
};
export async function api<T = any>(
  path: string,
  data?: unknown,
  method = data === undefined ? "GET" : "POST",
): Promise<T> {
  const r = await fetch("/api" + path, {
    method,
    cache: "no-store",
    headers: { "Content-Type": "application/json", "X-Journal": "1" },
    body: JSON.stringify(data),
  });
  const v = await r.json().catch(() => null);
  if (!r.ok) {
    if (r.status === 401 && path !== "/me" && path !== "/login")
      location.replace("/");
    throw Error(v?.detail || "无法连接本地服务，请检查后端");
  }
  return v;
}
