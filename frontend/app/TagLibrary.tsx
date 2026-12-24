import { useState, useEffect, useRef } from "react";
import { Tags, X } from "lucide-react";
import { api } from "./api";
import {
  type Tag,
  type Kind,
  dimensions,
  kinds,
  same,
  useTags,
} from "./entries";

export function TagLibrary({
  revision,
  ids,
  select,
  changed,
}: {
  revision: number;
  ids: string[];
  select: (ids: string[]) => void;
  changed: () => void;
}) {
  const { tags, error, refresh } = useTags(revision);
  const initial = useRef(ids[0]);
  const [expanded, expand] = useState(
    !!ids.length || new URLSearchParams(location.search).get("manage") === "1",
  );
  const [q, type] = useState(""),
    [kind, pick] = useState<Kind | "">(""),
    [active, open] = useState<string>("");
  const [err, fail] = useState(""),
    [name, rename] = useState(""),
    [category, setKind] = useState<Kind>("custom");
  const [target, merge] = useState(""),
    [busy, wait] = useState(false),
    [limit, more] = useState(25);
  const filtered = tags.filter(
    (t) => (!kind || t.kind === kind) && same(t.name).includes(same(q)),
  );
  const current = tags.find((t) => t.id === active);
  useEffect(() => {
    if (!initial.current || !tags.length) return;
    const selected = tags.find((t) => t.id === initial.current);
    initial.current = "";
    if (selected) {
      open(selected.id);
      rename(selected.name);
      setKind(selected.kind);
    }
  }, [tags]);
  function view(tag: Tag) {
    open(tag.id);
    rename(tag.name);
    setKind(tag.kind);
    merge("");
    fail("");
    select([tag.id]);
  }
  async function run(method: string) {
    if (
      method === "DELETE" &&
      !confirm("删除这个标签及所有记录中的对应索引？原文和审核内容将保留。")
    )
      return;
    if (
      method === "merge" &&
      !confirm("合并后将把所有关联转到目标标签，此操作不可撤销。继续吗？")
    )
      return;
    wait(true);
    fail("");
    try {
      const base = active ? "/tags/" + active : "/tags";
      const result = await api(
        method === "merge" ? base + "/merge/" + target : base,
        ["DELETE", "merge"].includes(method)
          ? undefined
          : { name, kind: category },
        method === "merge" ? "POST" : method,
      );
      const id =
        method === "DELETE" ? "" : method === "merge" ? target : result.id;
      if (method === "merge") {
        const dest = tags.find((t) => t.id === target);
        if (dest) view(dest);
      } else {
        open(id);
        select(id ? [id] : []);
      }
      changed();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="tag-library">
      <details
        open={expanded}
        onToggle={(e) => {
          expand(e.currentTarget.open);
          if (e.currentTarget.open) refresh();
        }}
      >
        <summary>
          <Tags size={16} />
          筛选与管理标签
        </summary>
        <fieldset disabled={busy}>
          <div className="token-line">
            <input
              aria-label="搜索标签"
              value={q}
              placeholder="搜索标签"
              onChange={(e) => {
                type(e.target.value);
                more(25);
              }}
            />
            <select
              aria-label="筛选标签类别"
              value={kind}
              onChange={(e) => {
                pick(e.target.value as Kind);
                more(25);
              }}
            >
              <option value="">所有类别</option>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {dimensions[k]}
                </option>
              ))}
            </select>
            <button
              onClick={() => {
                open("new");
                rename(q);
                setKind(kind || "custom");
                fail("");
              }}
            >
              新建标签
            </button>
          </div>
          {error ? (
            <button onClick={refresh}>读取失败，重试</button>
          ) : (
            <>
              <div className="tokens">
                {filtered.slice(0, limit).map((t) => (
                  <button
                    key={t.id}
                    onClick={() => view(t)}
                    aria-pressed={t.id === active}
                  >
                    {dimensions[t.kind]} · {t.name} <small>{t.uses}</small>
                  </button>
                ))}
                {!filtered.length && <small>没有匹配的标签。</small>}
                {filtered.length > limit && (
                  <button onClick={() => more(limit + 25)}>显示更多</button>
                )}
              </div>
              {tags.length > 0 && (
                <select
                  aria-label="叠加标签筛选"
                  value=""
                  onChange={(e) => {
                    select([...new Set([...ids, e.target.value])]);
                    open("");
                  }}
                >
                  <option disabled value="">
                    同时包含其他标签…
                  </option>
                  {tags
                    .filter((t) => !ids.includes(t.id))
                    .map((t) => (
                      <option value={t.id} key={t.id}>
                        {dimensions[t.kind]} · {t.name}
                      </option>
                    ))}
                </select>
              )}
            </>
          )}
          {(current || active === "new") && (
            <section className="tag-detail">
              {current && (
                <>
                  <h2>#{current.name}</h2>
                  <p>
                    {current.uses} 条记录 ·{" "}
                    {current.recent
                      ? "最近使用 " +
                        new Date(current.recent).toLocaleString("zh-CN")
                      : "尚未使用"}
                  </p>
                  <small>
                    下方列出符合当前筛选的记录。改名、换类或删除不会改写正文。
                  </small>
                </>
              )}
              <div className="token-line">
                <input
                  aria-label="标签名称"
                  maxLength={300}
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                />
                <select
                  aria-label="管理标签类别"
                  value={category}
                  onChange={(e) => setKind(e.target.value as Kind)}
                >
                  {kinds.map((k) => (
                    <option key={k} value={k}>
                      {dimensions[k]}
                    </option>
                  ))}
                </select>
                <button
                  disabled={!name.trim()}
                  onClick={() => run(current ? "PATCH" : "POST")}
                >
                  {current ? "保存标签" : "创建标签"}
                </button>
              </div>
              {current && (
                <div className="token-line">
                  <select
                    aria-label="合并目标"
                    value={target}
                    onChange={(e) => merge(e.target.value)}
                  >
                    <option value="">合并到…</option>
                    {tags
                      .filter((t) => t.id !== active)
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {dimensions[t.kind]} · {t.name}
                        </option>
                      ))}
                  </select>
                  <button disabled={!target} onClick={() => run("merge")}>
                    合并标签
                  </button>
                  <button className="danger" onClick={() => run("DELETE")}>
                    删除标签
                  </button>
                </div>
              )}
            </section>
          )}
          {err && <p role="alert">{err}</p>}
        </fieldset>
      </details>
      <div className="tokens">
        {ids.map((id) => (
          <button
            key={id}
            onClick={() => {
              select(ids.filter((x) => x !== id));
              open("");
            }}
          >
            #{tags.find((t) => t.id === id)?.name || "已选标签"}
            <X size={14} />
          </button>
        ))}
      </div>
    </div>
  );
}
