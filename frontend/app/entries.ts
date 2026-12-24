import { get, set, del } from "idb-keyval";
import { api } from "./api";
import { useEffect, useState } from "react";

export const dimensions = {
  time: "时间",
  location: "地点",
  person: "人物",
  emotion: "心情",
  activity: "活动",
  weather: "天气",
  topic: "主题",
  custom: "自定义",
};
export type Kind = keyof typeof dimensions;
export const kinds = Object.keys(dimensions) as Kind[];
export type Tag = {
  name: string;
  kind: Kind;
  id: string;
  uses: number;
  recent: string | null;
};
export type Mark = {
  id?: string;
  name: string;
  kind: Kind;
  note?: string;
  source: "manual" | "module" | "markdown" | "ai";
  ref?: string;
};
export type FileItem = {
  id: string;
  kind: "image" | "audio";
  mime: string;
  size: number;
  local?: boolean;
  transcript: string;
  status?: string;
  analyze?: boolean;
};
export type Extra = {
  event_start?: string | null;
  event_end?: string | null;
  marks?: Mark[];
  body_choices?: Record<string, Kind>;
  attachments?: FileItem[];
};
export const sources = {
  markdown: "正文",
  module: "补充信息",
  manual: "手动添加",
  ai: "识别后确认",
};
export const same = (name: string) =>
  name.trim().normalize("NFKC").toLowerCase();
export const hasData = (x: Extra & { content: string }) =>
  !!(
    x.content ||
    x.attachments?.length ||
    x.marks?.length ||
    x.event_start ||
    x.event_end
  );
export function useTags(revision = 0) {
  const [tags, list] = useState<Tag[]>([]),
    [error, fail] = useState(""),
    [tick, reload] = useState(0);
  useEffect(() => {
    let live = true;
    api<Tag[]>("/tags")
      .then((data) => {
        if (live) {
          list(data);
          fail("");
        }
      })
      .catch((e) => {
        if (live) fail(e.message);
      });
    return () => {
      live = false;
    };
  }, [revision, tick]);
  return { tags, error, refresh: () => reload((x) => x + 1) };
}
export function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
function key(owner: string, id: string) {
  return "shiguang.file." + owner + "." + id;
}
export async function stage(
  owner: string,
  file: Blob,
  kind: FileItem["kind"],
): Promise<FileItem> {
  const id = randomId();
  await set(key(owner, id), file);
  return {
    id,
    kind,
    mime: file.type,
    size: file.size,
    local: true,
    transcript: "",
  };
}
export function forget(owner: string, items: FileItem[] = []) {
  try {
    const used: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith("shiguang.draft." + owner + "."))
        used.push(localStorage.getItem(k) || "");
    }
    for (const item of items)
      if (item.local && !used.some((v) => v.includes(item.id)))
        void del(key(owner, item.id)).catch(() => {});
  } catch {
    /* A blocked storage read cannot prove an attachment is unused. */
  }
}
export async function payload(owner: string, extra: Extra) {
  const caps = await api("/media-capabilities").catch(() => null);
  if (!caps || typeof caps.image !== "boolean")
    throw Error("未连接新版服务，请检查网络或重启拾光后端。");
  const attachments = await Promise.all(
    (extra.attachments || []).map(async (f) => {
      const item = {
        id: f.id,
        kind: f.kind,
        transcript: f.transcript,
        analyze: !!f.analyze,
      };
      if (!f.local) return item;
      const file = await get<Blob>(key(owner, f.id));
      if (!file) throw Error("本机附件丢失，请移除后重新添加。");
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = () => reject(Error("附件读取失败。"));
        reader.readAsDataURL(file);
      });
      return { ...item, data };
    }),
  );
  return {
    attachments,
    event_start: extra.event_start || null,
    event_end: extra.event_end || null,
    marks:
      extra.marks?.filter((m) => ["module", "manual"].includes(m.source)) || [],
    body_choices: extra.body_choices || {},
  };
}
export function useFiles(owner: string, items: FileItem[]) {
  const ids = items
    .filter((x) => x.local)
    .map((x) => x.id)
    .join(",");
  const [urls, list] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    const made: Record<string, string> = {};
    async function load() {
      for (const id of ids.split(",").filter(Boolean)) {
        const file = await get<Blob>(key(owner, id)).catch(() => undefined);
        if (!live) return;
        if (file) made[id] = URL.createObjectURL(file);
      }
      if (live) list(made);
    }
    load();
    return () => {
      live = false;
      Object.values(made).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [owner, ids]);
  return Object.fromEntries(
    items.map((f) => [f.id, f.local ? urls[f.id] : "/api/media/" + f.id]),
  );
}
