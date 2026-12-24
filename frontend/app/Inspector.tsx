import { useState, useEffect, useRef, useMemo, type ReactNode } from "react";
import {
  PanelRightClose,
  PanelRightOpen,
  SlidersHorizontal,
  ListTree,
  Tags,
  ArrowUpRight,
  CalendarDays,
  Paperclip,
} from "lucide-react";
import { type Extra, type Tag, dimensions, kinds, same } from "./entries";
import { outline } from "./markdown";
import { propertyIcons } from "./Dimensions";
import { usePreference } from "./Sidebar";

type Value = Extra & {
  content: string;
  record_date: string;
  created_at?: string;
};
type Props = {
  value: Value;
  children?: ReactNode;
  context?: ReactNode;
  words?: string[];
  tags?: Tag[];
  update?: (patch: Extra) => void;
  onJump: (index: number, offset: number) => void;
};
const panes = [
  ["属性", SlidersHorizontal],
  ["大纲", ListTree],
  ["标签", Tags],
] as const;

export function Inspector({
  value,
  children,
  context,
  words,
  tags = [],
  update,
  onJump,
}: Props) {
  const [folded, fold] = usePreference("shiguang.rightFolded");
  const [tab, select] = useState(0);
  const [drawer, slide] = useState(false);
  const [small, resize] = useState(
    () => matchMedia("(max-width: 1100px)").matches,
  );
  const ref = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
  }, [tab]);
  const opener = useRef<HTMLButtonElement>(null);
  const hidden = small ? !drawer : folded;
  const headings = useMemo(() => outline(value.content), [value.content]);
  const marks = value.marks || [];
  const manual = marks.filter(
    (m) => m.source === "manual" || m.source === "module",
  );
  const confirmed = marks.filter((m) => m.source === "ai");
  const inline =
    words || marks.filter((m) => m.source === "markdown").map((m) => m.name);
  useEffect(() => {
    const media = matchMedia("(max-width: 1100px)");
    const change = () => {
      resize(media.matches);
      slide(false);
    };
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  useEffect(() => {
    if (drawer)
      ref.current
        ?.querySelector<HTMLButtonElement>("[aria-selected=true]")
        ?.focus();
  }, [drawer]);
  function dismiss() {
    if (small) slide(false);
    else fold(true);
    requestAnimationFrame(() => opener.current?.focus());
  }
  function jump(i: number, offset: number) {
    if (small) slide(false);
    onJump(i, offset);
  }
  return (
    <>
      <button
        ref={opener}
        className="panel-open"
        aria-label="展开右侧面板"
        title="展开右侧面板"
        hidden={!hidden}
        onClick={() => (small ? slide(true) : fold(false))}
      >
        <PanelRightOpen size={18} />
      </button>
      {drawer && <div className="panel-shade" onClick={dismiss} />}
      <aside
        ref={ref}
        aria-label="记录辅助面板"
        className="inspector"
        hidden={hidden}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            dismiss();
          }
          if (drawer && e.key === "Tab") {
            const controls = Array.from(
              ref.current!.querySelectorAll<HTMLElement>(
                "button:not(:disabled),a[href],input,select",
              ),
            ).filter((el) => el.tabIndex >= 0 && el.getClientRects().length);
            const first = controls[0],
              last = controls.at(-1);
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last?.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <header>
          <div
            role="tablist"
            aria-label="记录信息"
            onKeyDown={(e) => {
              if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
              const i = (tab + (e.key === "ArrowRight" ? 1 : 2)) % 3;
              select(i);
              e.currentTarget.querySelectorAll("button")[i].focus();
            }}
          >
            {panes.map(([label, Icon], i) => (
              <button
                key={label}
                role="tab"
                tabIndex={tab === i ? 0 : -1}
                aria-selected={tab === i}
                onClick={() => select(i)}
              >
                <Icon size={15} />
                {label}
              </button>
            ))}
          </div>
          <button
            aria-label="折叠右侧面板"
            title="折叠右侧面板"
            onClick={dismiss}
          >
            <PanelRightClose size={17} />
          </button>
        </header>
        <div className="panel-scroll" ref={scroll}>
          {context}
          <div role="tabpanel" aria-label="属性" hidden={tab !== 0}>
            <h3>记录属性</h3>
            {children ||
              kinds.map((k) => {
                const Icon = propertyIcons[k];
                const values = manual
                  .filter((m) => m.kind === k)
                  .map((m) => m.name + (m.note ? " · " + m.note : ""));
                if (k === "time")
                  values.unshift(
                    ...[value.event_start, value.event_end]
                      .filter(Boolean)
                      .map((v) => v!.replace("T", " ").slice(0, 16)),
                  );
                return (
                  <div key={k} className="property-line">
                    <Icon size={16} />
                    {dimensions[k]}
                    <span>{values.join("、") || "—"}</span>
                  </div>
                );
              })}
            <div className="file-meta">
              <h3>文档信息</h3>
              <div>
                <CalendarDays size={15} />
                记录日期<time>{value.record_date || "—"}</time>
              </div>
              {value.created_at && (
                <div>
                  创建时间
                  <time>
                    {new Date(value.created_at).toLocaleString("zh-CN", {
                      hour12: false,
                    })}
                  </time>
                </div>
              )}
              <div>
                <Paperclip size={15} />
                附件<span>{value.attachments?.length || 0} 个</span>
              </div>
            </div>
          </div>
          <div role="tabpanel" aria-label="大纲" hidden={tab !== 1}>
            <h3>文档大纲</h3>
            {!headings.length && (
              <p>暂无标题。用「# 标题」或「## 小标题」组织段落。</p>
            )}
            {headings.map(({ level, label, offset }, i) => (
              <button
                key={offset}
                className="outline-line"
                style={{ paddingLeft: (level - 1) * 12 + 4 }}
                onClick={() => jump(i, offset)}
              >
                <small>H{level}</small>
                {label}
              </button>
            ))}
          </div>
          <div role="tabpanel" aria-label="标签" hidden={tab !== 2}>
            <h3>正文标签</h3>
            {!inline.length && <p>在正文输入 #标签 后会显示在这里。</p>}
            <div className="inline-tags">
              {inline.map((n) => {
                const match = tags.find(
                  (t) =>
                    same(t.name) === same(n) &&
                    (!value.body_choices?.[n] ||
                      t.kind === value.body_choices[n]),
                );
                return (
                  <span key={n}>
                    #{n}
                    {match &&
                    tags.filter((t) => same(t.name) === same(n)).length === 1
                      ? " · " + dimensions[match.kind]
                      : ""}
                  </span>
                );
              })}
            </div>
            <h3>属性标签</h3>
            {!manual.length && <p>暂无属性标签</p>}
            {manual.map((m, i) => (
              <div className="tag-line" key={i}>
                <small>{dimensions[m.kind]}</small>
                {m.name}
                {update && (
                  <button
                    aria-label={"移除属性标签" + m.name}
                    onClick={() =>
                      update({ marks: marks.filter((x) => x !== m) })
                    }
                  >
                    移除
                  </button>
                )}
              </div>
            ))}
            {update && (
              <button className="panel-link" onClick={() => select(0)}>
                编辑属性 <ArrowUpRight size={14} />
              </button>
            )}
            {confirmed.length > 0 && (
              <>
                <h3>识别后确认</h3>
                {confirmed.map((m, i) => (
                  <div className="tag-line" key={i}>
                    <small>{dimensions[m.kind]}</small>
                    {m.name}
                  </div>
                ))}
              </>
            )}
            <a
              className="panel-link"
              href="/records?manage=1"
              target="_blank"
              rel="noopener noreferrer"
            >
              管理全部标签 <ArrowUpRight size={14} />
            </a>
          </div>
        </div>
      </aside>
    </>
  );
}
