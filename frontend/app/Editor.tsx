import { md, names, insertable, scrollEditor, jumpToHeading } from "./markdown";
import { Inspector } from "./Inspector";
import { useMemo, useRef, useState, type RefObject } from "react";
import {
  Bold,
  Italic,
  Heading,
  Link2,
  MoreHorizontal,
  Hash,
  Quote,
  List,
  ListOrdered,
  Code2,
} from "lucide-react";
import { api } from "./api";
import { Attachments, UploadButtons } from "./Attachments";
import { Dimensions } from "./Dimensions";
import {
  dimensions,
  kinds,
  same,
  useTags,
  type Extra,
  type Kind,
  type Tag,
} from "./entries";

export function Rendered({
  text,
  urls,
}: {
  text: string;
  urls: Record<string, string>;
}) {
  // Raw HTML is disabled. Only validated local attachment URLs are emitted.
  return (
    <div
      className="prose-md"
      dangerouslySetInnerHTML={{ __html: md.render(text, { urls }) }}
    />
  );
}
const actions = [
  ["一级标题", "# ", "", "标题"],
  ["二级标题", "## ", "", "标题"],
  ["三级标题", "### ", "", "标题"],
  ["粗体", "**", "**", "文字"],
  ["斜体", "*", "*", "文字"],
  ["删除线", "~~", "~~", "文字"],
  ["有序列表", "1. ", "", "列表"],
  ["无序列表", "- ", "", "列表"],
  ["引用", "> ", "", "引用"],
  ["行内代码", "`", "`", "代码"],
  ["代码块", "```\n", "\n```", "代码"],
  ["超链接", "[", "](https://)", "说明"],
  ["分割线", "\n---\n", "", ""],
];
type Value = Extra & { content: string; record_date: string };
export function Editor({
  value,
  update,
  owner,
  urls,
  area,
  save,
  onBusy,
  disabled = false,
}: {
  value: Value;
  update: (p: Partial<Value>) => void;
  owner: string;
  urls: Record<string, string>;
  area: RefObject<HTMLTextAreaElement | null>;
  save: () => void;
  onBusy: (b: boolean) => void;
  disabled?: boolean;
}) {
  const { tags, error, refresh } = useTags();
  const [mode, setMode] = useState(0),
    [more, expand] = useState(false),
    [popup, show] = useState<{ start: number; end: number; q: string }>();
  const [creating, creatingNow] = useState(false);
  const [working, markBusy] = useState(false);
  const [kind, choose] = useState<Kind | "">(""),
    [err, fail] = useState("");
  const writing = useRef<HTMLDivElement>(null);
  const pos = useRef([0, 0]);
  const { content, attachments = [], marks = [], body_choices = {} } = value;
  const words = useMemo(() => names(content), [content]);
  const related = tags.filter(
    (t) => content.includes(t.name) || marks.some((m) => m.name === t.name),
  );
  const options = [...new Set([...related, ...tags])]
    .filter(
      (t) =>
        (!kind || kind === t.kind) &&
        insertable.test(t.name) &&
        same(t.name).includes(same(popup?.q || "")),
    )
    .slice(0, 18);
  function caret(from: number, to = from) {
    pos.current = [from, to];
    requestAnimationFrame(() => {
      const el = area.current;
      if (el) {
        el.focus();
        el.setSelectionRange(from, to);
      }
    });
  }
  function watch(el: HTMLTextAreaElement) {
    const start = el.selectionStart,
      end = el.selectionEnd;
    pos.current = [start, end];
    const hit = el.value
      .slice(0, start)
      .match(/(?<![\p{L}\p{N}_#\\/])#([\p{L}\p{N}_-]{0,64})$/u);
    if (hit && start === end) {
      const index = start - hit[0].length;
      const probe =
        el.value.slice(0, index) + "#sgprobe " + el.value.slice(end);
      if (names(probe).includes("sgprobe")) {
        show({ start: index, end, q: hit[1] });
        return;
      }
    }
    show(undefined);
  }
  function put(
    before: string,
    after = "",
    fallback = "",
    block = false,
    extra: Extra = {},
  ) {
    let [a, b] = pos.current;
    const selected = content.slice(a, b) || fallback;
    if (block && a && content[a - 1] !== "\n") before = "\n" + before;
    const text =
      content.slice(0, a) + before + selected + after + content.slice(b);
    if (text.length > 12000) {
      fail("正文最多 12000 个字符。");
      return;
    }
    update({ content: text, ...extra });
    show(undefined);
    expand(false);
    fail("");
    caret(a + before.length, a + before.length + selected.length);
  }
  function format(i: number) {
    const [, prefix, suffix, example] = actions[i];
    put(prefix, suffix, example, [0, 1, 2, 6, 7, 8, 10].includes(i));
  }
  function insert(name: string, k: Kind, created?: Tag) {
    if (!popup) return;
    const next = content.slice(popup.end);
    const label =
      "#" + name + (!next || /^[\p{L}\p{N}_-]/u.test(next) ? " " : "");
    const text = content.slice(0, popup.start) + label + next;
    if (text.length > 12000) {
      fail("正文最多 12000 个字符。");
      return;
    }
    update({
      content: text,
      ...(created &&
      !marks.some((m) => m.kind === k && same(m.name) === same(name))
        ? {
            marks: [
              ...marks,
              { name, kind: k, source: "manual", id: created.id },
            ],
          }
        : {}),
      body_choices: { ...body_choices, [name]: k },
    });
    caret(popup.start + label.length);
    show(undefined);
    choose("");
    fail("");
  }
  async function create() {
    if (!popup || working) return;
    try {
      onBusy(true);
      creatingNow(true);
      const t = await api<Tag>("/tags", {
        name: popup.q,
        kind: kind || "custom",
      });
      refresh();
      insert(t.name, t.kind, t);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      creatingNow(false);
      onBusy(false);
    }
  }
  return (
    <fieldset
      disabled={disabled || creating}
      className={"writer " + (mode === 2 ? "split" : "")}
      onKeyDown={(e) => {
        if (e.key === "Escape" && (popup || more)) {
          e.preventDefault();
          e.stopPropagation();
          show(undefined);
          expand(false);
        }
      }}
    >
      <Inspector
        value={value}
        words={words}
        update={update}
        tags={tags}
        onJump={(index, offset) => {
          show(undefined);
          if (mode !== 1) caret(offset);
          requestAnimationFrame(() => {
            if (area.current) {
              scrollEditor(area.current, offset);
              area.current.scrollIntoView({ block: "nearest" });
            }
            jumpToHeading(writing.current, index);
          });
        }}
      >
        <Dimensions
          value={value}
          update={update}
          tags={tags}
          day={value.record_date}
        />
      </Inspector>
      <div className="writer-top">
        <div className="editor-modes">
          {["编辑", "预览", "分屏"].map((n, i) => (
            <button
              key={n}
              disabled={working}
              onClick={() => {
                setMode(i);
                show(undefined);
                if (i !== 1) caret(pos.current[0], pos.current[1]);
              }}
              aria-pressed={mode === i}
            >
              {n}
            </button>
          ))}
        </div>
        {mode !== 1 && (
          <div
            className="tools"
            onMouseDown={(e) => {
              if ((e.target as Element).closest("button")) e.preventDefault();
            }}
          >
            {[
              [0, Heading],
              [3, Bold],
              [4, Italic],
              [8, Quote],
              [7, List],
              [6, ListOrdered],
              [9, Code2],
              [11, Link2],
            ].map(([n, Icon]) => {
              const i = Number(n);
              const Glyph = Icon as typeof Bold;
              return (
                <button
                  aria-label={actions[i][0]}
                  key={i}
                  title={actions[i][0]}
                  onClick={() => format(i)}
                >
                  <Glyph size={16} />
                </button>
              );
            })}
            <button
              title="插入标签"
              aria-label="插入标签"
              onClick={() => {
                const a = pos.current[0];
                const prefix = a && !/\s/.test(content[a - 1]) ? " #" : "#";
                pos.current = [a, a];
                put(prefix);
                show({
                  start: a + prefix.length - 1,
                  end: a + prefix.length,
                  q: "",
                });
              }}
            >
              <Hash size={16} />
            </button>
            <UploadButtons
              owner={owner}
              items={attachments}
              onBusy={(b) => {
                markBusy(b);
                onBusy(b);
              }}
              add={(item) => {
                const next = [...attachments, item];
                if (item.kind === "image" && content.length < 11930) {
                  pos.current = [pos.current[1], pos.current[1]];
                  put("![图片](/api/media/" + item.id + ")\n", "", "", true, {
                    attachments: next,
                  });
                } else update({ attachments: next });
              }}
            />
            <button
              aria-label="更多格式"
              aria-expanded={more}
              onClick={() => expand(!more)}
            >
              <MoreHorizontal size={17} />
            </button>
          </div>
        )}
      </div>
      {more && mode !== 1 && (
        <div className="tokens formats">
          {actions.map(([name], i) => (
            <button
              key={name}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => format(i)}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      <div className="writing" ref={writing}>
        {mode !== 1 && !content && (
          <h1 className="empty-heading" onClick={() => area.current?.focus()}>
            此刻，想记下什么？
          </h1>
        )}
        {mode !== 1 && (
          <textarea
            aria-label="记录正文"
            ref={area}
            value={content}
            maxLength={12000}
            placeholder="一件小事，一个念头，或是此刻的心情…"
            onChange={(e) => {
              update({ content: e.target.value });
              watch(e.target);
            }}
            onSelect={(e) => {
              pos.current = [
                e.currentTarget.selectionStart,
                e.currentTarget.selectionEnd,
              ];
            }}
            onClick={(e) => watch(e.currentTarget)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.ctrlKey || e.metaKey) {
                if (e.key === "Enter") {
                  e.preventDefault();
                  save();
                  return;
                }
                const idx = ({ b: 3, i: 4, k: 11 } as Record<string, number>)[
                  e.key.toLowerCase()
                ];
                if (idx !== undefined) {
                  e.preventDefault();
                  format(idx);
                }
              } else if (popup && e.key === "Tab" && options[0]) {
                e.preventDefault();
                insert(options[0].name, options[0].kind);
              } else if (
                ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
                  e.key,
                )
              )
                show(undefined);
            }}
          />
        )}
        {mode !== 0 &&
          (content ? (
            <Rendered text={content} urls={urls} />
          ) : (
            <small>写下内容后可在这里预览。</small>
          ))}
      </div>
      {popup && mode !== 1 && (
        <section className="tag-picker">
          <div className="token-line">
            <input
              aria-label="搜索已有标签"
              placeholder="搜索或创建标签"
              value={popup.q}
              maxLength={64}
              onChange={(e) => show({ ...popup, q: e.target.value })}
            />
            <select
              aria-label="标签类别"
              value={kind}
              onChange={(e) => choose(e.target.value as Kind)}
            >
              <option value="">全部类别</option>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {dimensions[k]}
                </option>
              ))}
            </select>
            <button
              onClick={() => {
                show(undefined);
                caret(popup.end);
              }}
            >
              收起
            </button>
          </div>
          <small>本条相关与最近使用 · 按 Tab 插入首项</small>
          <div className="tokens">
            {options.map((t) => (
              <button key={t.id} onClick={() => insert(t.name, t.kind)}>
                #{t.name} · {dimensions[t.kind]}
              </button>
            ))}
            {insertable.test(popup.q) &&
              !options.some(
                (t) =>
                  same(t.name) === same(popup.q) &&
                  t.kind === (kind || "custom"),
              ) && (
                <button onClick={create}>
                  创建 #{popup.q} · {dimensions[kind || "custom"]}
                </button>
              )}
          </div>
          {error && <button onClick={refresh}>标签未加载，点此重试</button>}
        </section>
      )}
      {err && <p role="alert">{err}</p>}
      {words.map((n) => {
        const matches = new Set(
          [...tags, ...marks]
            .filter((t) => same(t.name) === same(n))
            .map((t) => t.kind),
        );
        if (matches.size < 2) return null;
        return (
          <label key={n} className="token-line">
            #{n} 同名标签
            <select
              aria-label={n + "的类别"}
              value={body_choices[n] || ""}
              onChange={(e) =>
                update({
                  body_choices: {
                    ...body_choices,
                    [n]: e.target.value as Kind,
                  },
                })
              }
            >
              <option disabled value="">
                选择类别
              </option>
              {[...matches].map((k) => (
                <option key={k} value={k}>
                  {dimensions[k]}
                </option>
              ))}
            </select>
          </label>
        );
      })}
      <Attachments
        items={attachments}
        urls={urls}
        change={(items, removed) =>
          update({
            attachments: items,
            ...(removed
              ? {
                  content: content.replaceAll(
                    "![图片](/api/media/" + removed + ")",
                    "",
                  ),
                }
              : {}),
          })
        }
      />
    </fieldset>
  );
}
