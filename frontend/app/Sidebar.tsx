import { excerpt } from "./markdown";
import Hills from "./Hills";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Orbit,
  Plus,
  FileText,
  SquarePen,
  BookOpen,
  Layers3,
  MessagesSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Ellipsis,
  UserRound,
  Settings,
  LogOut,
  X,
  Menu,
  ArrowUpRight,
} from "lucide-react";
import { api, type Entry } from "./api";

const links = [
  { name: "写下记录", href: "/", Icon: SquarePen },
  { name: "我的记录", href: "/records", Icon: BookOpen },
  { name: "我的记忆", href: "/memory", Icon: Layers3 },
  { name: "记忆对话", href: "/chat", Icon: MessagesSquare },
];

type Props = {
  user: string;
  section: number;
  rows: Entry[];
  open: (id: string) => void;
  privacy: string;
  children: ReactNode;
};

export function usePreference(key: string) {
  const [enabled, setEnabled] = useState(() => {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  function update(value: boolean) {
    setEnabled(value);
    try {
      localStorage.setItem(key, value ? "1" : "0");
    } catch {
      // Keep the control usable when the browser blocks storage.
    }
  }
  return [enabled, update] as const;
}

export function Sidebar({
  user,
  section,
  rows,
  open,
  privacy,
  children,
}: Props) {
  const [compact, fold] = usePreference("shiguang.compact");
  const [mobile, slide] = useState(false);
  const [menu, showMenu] = useState(false);
  const [panel, showPanel] = useState("");
  const [hidden, hideRecent] = usePreference("shiguang.hideRecent." + user);
  const [logoutError, setLogoutError] = useState("");
  const account = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const media = matchMedia("(max-width: 800px)");
    const reset = () => {
      slide(false);
      showMenu(false);
    };
    media.addEventListener("change", reset);
    return () => media.removeEventListener("change", reset);
  }, []);

  function dismiss() {
    showMenu(false);
    slide(false);
    if (mobile) trigger.current?.focus();
  }

  useEffect(() => {
    if (mobile) close.current?.focus();
  }, [mobile]);
  useEffect(() => {
    if (!menu) return;
    function outside(e: Event) {
      if (!account.current?.contains(e.target as Node)) showMenu(false);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [menu]);

  function inspect(title: string) {
    dismiss();
    showPanel(title);
    dialog.current?.showModal();
  }
  const avatar = (
    <span className="portrait">{Array.from(user)[0].toUpperCase()}</span>
  );
  return (
    <div
      className={
        "journal-shell" +
        (compact ? " compact" : "") +
        (mobile ? " drawer-open" : "")
      }
    >
      <button
        ref={trigger}
        className="drawer-toggle"
        aria-label="打开侧边栏"
        aria-expanded={mobile}
        aria-controls="journal-sidebar"
        onClick={() => slide(true)}
      >
        <Menu size={22} />
      </button>
      {mobile && <div aria-hidden className="drawer-shade" onClick={dismiss} />}
      <aside
        id="journal-sidebar"
        aria-label="拾光侧边栏"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            if (menu) {
              showMenu(false);
              account.current?.querySelector("button")?.focus();
            } else dismiss();
          }
        }}
      >
        <div className="rail-top">
          <Link className="logo" href="/" onClick={dismiss}>
            <Orbit size={28} strokeWidth={1.6} />
            拾光
          </Link>
          <button
            className="rail-fold"
            title={compact ? "展开侧边栏" : "折叠侧边栏"}
            aria-expanded={!compact}
            onClick={() => fold(!compact)}
          >
            {compact ? (
              <PanelLeftOpen size={19} />
            ) : (
              <PanelLeftClose size={19} />
            )}
          </button>
          <button
            className="rail-close"
            ref={close}
            aria-label="关闭侧边栏"
            onClick={dismiss}
          >
            <X size={20} />
          </button>
        </div>
        <Link
          className="new-entry"
          href="/?new=1"
          title="新建记录"
          aria-label="新建记录"
          onClick={(e) => {
            dismiss();
            if (!section && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
              e.preventDefault();
              window.dispatchEvent(new Event("shiguang:new"));
            }
          }}
        >
          <Plus size={18} />
          <span>新建记录</span>
        </Link>
        <nav aria-label="主导航">
          {links.map(({ name, href, Icon }, i) => (
            <Link
              key={href}
              href={href}
              title={name}
              aria-label={name}
              aria-current={i === section ? "page" : undefined}
              onClick={(e) => {
                dismiss();
                if (!i && !section && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
                  e.preventDefault();
                  requestAnimationFrame(() =>
                    document
                      .querySelector<HTMLTextAreaElement>(".compose textarea")
                      ?.focus(),
                  );
                }
              }}
            >
              <Icon size={19} strokeWidth={1.65} />
              <span>{name}</span>
            </Link>
          ))}
        </nav>
        {!hidden && (
          <section className="recent">
            <div className="recent-title">
              最近记录
              <Link
                href="/records"
                onClick={dismiss}
                aria-label="查看全部记录"
                title="查看全部记录"
              >
                <ArrowUpRight size={16} />
              </Link>
            </div>
            <div className="recent-list">
              {rows.slice(0, 10).map((r) => (
                <button
                  key={r.id}
                  onClick={() => {
                    dismiss();
                    open(r.id);
                  }}
                >
                  <FileText size={14} />
                  <span>{excerpt(r.content).title}</span>
                  <time dateTime={r.record_date}>
                    {r.record_date.slice(5).replace("-", "/")}
                  </time>
                </button>
              ))}
              {!rows.length && <p>写下的第一条记录，会出现在这里。</p>}
            </div>
          </section>
        )}
        <div className="rail-art">
          <Hills />
        </div>
        <div ref={account} className="rail-account">
          <button
            className="account-trigger"
            aria-label="账号菜单"
            title={user}
            aria-expanded={menu}
            onClick={() => showMenu(!menu)}
          >
            {avatar}
            <span className="truncate">{user}</span>
            <Ellipsis size={18} />
          </button>
          {menu && (
            <div className="account-options">
              <button onClick={() => inspect("个人资料")}>
                <UserRound size={17} />
                个人资料
              </button>
              <button onClick={() => inspect("设置")}>
                <Settings size={17} />
                设置
              </button>
              <button
                title="退出登录"
                onClick={async () => {
                  try {
                    await api("/logout", {});
                    location.replace("/");
                  } catch {
                    setLogoutError("退出失败，请重试。");
                  }
                }}
              >
                <LogOut size={17} />
                退出登录
              </button>
              {logoutError && <p role="alert">{logoutError}</p>}
            </div>
          )}
        </div>
      </aside>
      <div className="journal-content" inert={mobile}>
        {children}
      </div>
      <dialog
        className="account-dialog"
        ref={dialog}
        aria-label={panel}
        onClose={() => showPanel("")}
      >
        <div className="flex items-center justify-between">
          <h2>{panel}</h2>
          <button aria-label="关闭" onClick={() => dialog.current?.close()}>
            <X size={20} />
          </button>
        </div>
        {panel === "个人资料" && (
          <>
            <div className="flex items-center gap-3 my-5">
              {avatar}
              <span>{user}</span>
            </div>
            <p>{privacy}</p>
          </>
        )}
        {panel === "设置" && (
          <>
            <label className="flex items-center justify-between my-5">
              在侧边栏显示最近记录
              <input
                type="checkbox"
                checked={!hidden}
                onChange={(e) => {
                  hideRecent(!e.target.checked);
                }}
              />
            </label>
            <small>此设置仅保存在当前浏览器中。</small>
          </>
        )}
      </dialog>
    </div>
  );
}
