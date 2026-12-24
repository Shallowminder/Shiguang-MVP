"use client";
import Link from "next/link";
import { Sidebar } from "./Sidebar";
import { Chat } from "./Chat";
import { Memory } from "./Memory";
import { Detail } from "./Detail";
import { useState, useEffect, useRef, FormEvent } from "react";
import { Orbit, LockKeyhole, ArrowRight } from "lucide-react";
import { Composer } from "./Composer";
import { Archive } from "./Archive";
import { api, bindAccount, Entry } from "./api";
import { Explore, type Seed } from "./Explore";
import { purgeRecord } from "./exploreStore";

const logo = (
  <Link href="/" className="logo">
    <Orbit size={32} strokeWidth={1.7} />
    拾光
  </Link>
);
function Login({ privacy }: { privacy: string }) {
  const [reg, set] = useState(false),
    [err, error] = useState(""),
    [busy, wait] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    wait(true);
    try {
      await api(
        reg ? "/register" : "/login",
        Object.fromEntries(new FormData(e.currentTarget)),
      );
      location.replace("/");
    } catch (e) {
      error((e as Error).message);
      wait(false);
    }
  }
  return (
    <main className="login">
      <div className="relative mb-10">{logo}</div>
      <form onSubmit={submit} className="paper space-y-5">
        <h1>{reg ? "创建账号" : "欢迎回来"}</h1>
        <p>你不需要被定义，你只需要慢慢认识自己。</p>
        <label>
          用户名
          <input
            name="name"
            required
            autoComplete="username"
            minLength={2}
            maxLength={40}
            placeholder="中文、字母、数字或 _ . -"
          />
        </label>
        <label>
          密码
          <input
            name="password"
            type="password"
            required
            minLength={8}
            maxLength={128}
            autoComplete={reg ? "new-password" : "current-password"}
            placeholder="至少 8 位"
          />
        </label>
        {err && <p role="alert">{err}</p>}
        <button disabled={busy} className="primary w-full">
          {reg ? "注册并开始记录" : "登录"} <ArrowRight size={16} />
        </button>
        <button
          type="button"
          className="link w-full"
          onClick={() => {
            set(!reg);
            error("");
          }}
        >
          {reg ? "已有账号，去登录" : "第一次来？创建账号"}
        </button>
      </form>
      <small>{privacy}</small>
    </main>
  );
}

export function Journal({ section = 0 }: { section?: number }) {
  const [user, setUser] = useState<string | null>(null),
    [provider, mode] = useState(""),
    [err, error] = useState("");
  const [rows, list] = useState<Entry[]>([]);
  const [owner, identify] = useState("");
  const [selected, select] = useState<{
    id: string;
    focus?: string;
    editFocus?: boolean;
  }>();
  function open(id: string, focus?: string, editFocus = false) {
    select({ id, focus, editFocus });
  }
  const [seed, explore] = useState<Seed>();
  const [deleted, forget] = useState<string[]>([]);
  const [purgeError, warnPurge] = useState("");
  function removed(id: string) {
    forget((old) => [...old, id]);
    list((old) => old.filter((r) => r.id !== id));
    const problem = purgeRecord(owner, id);
    if (problem)
      warnPurge("记录已删除，但未能清理此浏览器中的探索摘录。" + problem);
  }
  const [revision, revise] = useState(0);
  const request = useRef(0);
  const privacy =
    provider === "mock"
      ? "本地演示 · Mock 规则提取和回答，记录不会发送给 DeepSeek。"
      : "保存、编辑和重试由拾光服务端处理，不发送给 DeepSeek。主动提问时，问题与检索片段可能发送给 DeepSeek。";
  function fail(e: Error) {
    error(e.message);
  }
  async function refresh() {
    const seq = ++request.current;
    try {
      const data = await api<Entry[]>("/records?offset=0");
      if (seq !== request.current) return;
      list(data);
      if (provider) error("");
    } catch (e) {
      if (seq === request.current) fail(e as Error);
    }
  }
  useEffect(() => {
    let active = true;
    function accountChange(event: StorageEvent) {
      if (event.key === "shiguang.authChanged") location.replace("/");
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) location.reload();
    }
    window.addEventListener("storage", accountChange);
    window.addEventListener("pageshow", restore);
    api("/mode")
      .then((v) => {
        if (active) mode(v.provider);
      })
      .catch(fail);
    api("/me")
      .then((v) => {
        if (!active) return;
        if (!v) {
          bindAccount("");
          setUser("");
          return;
        }
        if (!v.id) {
          error("请重新启动拾光后端以启用账号草稿。");
          return;
        }
        bindAccount(v.id);
        identify(v.id);
        setUser(v.name);
        refresh();
      })
      .catch((e) => {
        if (active) fail(e);
      });
    return () => {
      active = false;
      request.current++;
      window.removeEventListener("storage", accountChange);
      window.removeEventListener("pageshow", restore);
    };
  }, [section]);
  if (!provider || user === null)
    return (
      <main className="p-20 text-center">
        {err ? (
          <p role="alert">
            {err} <button onClick={() => location.reload()}>重新打开</button>
          </p>
        ) : (
          "正在打开拾光…"
        )}
      </main>
    );
  if (!user) return <Login privacy={privacy} />;
  return (
    <Sidebar
      user={user}
      section={section}
      rows={rows}
      open={open}
      privacy={privacy}
    >
      <main className={section ? "workspace archive" : "workspace home"}>
        {section === 0 && (
          <Composer
            key={owner}
            owner={owner}
            rows={rows}
            open={open}
            explore={(ids) => explore({ tab: 0, ids })}
            saved={(id) => {
              refresh();
              open(id);
            }}
          />
        )}
        {section === 1 && <Archive open={open} revision={revision} />}
        {section === 2 && <Memory open={open} revision={revision} />}
        {section === 3 && <Chat key={revision} open={open} />}
        {section !== 1 && (
          <small className="notice">
            <LockKeyhole size={14} />
            {privacy}
          </small>
        )}
        {err && (
          <p role="alert">
            {err} <button onClick={() => refresh()}>重试</button>
          </p>
        )}
        {purgeError && <p role="alert">{purgeError}</p>}
        {seed && (
          <Explore
            key={"explore-" + owner}
            owner={owner}
            rows={rows}
            seed={seed}
            deleted={deleted}
            open={open}
            close={() => explore(undefined)}
          />
        )}
        {selected && (
          <Detail
            key={selected.id}
            {...selected}
            close={() => select(undefined)}
            open={open}
            removed={removed}
            extract={(entry) => {
              select(undefined);
              explore({ tab: 1, entry });
            }}
            changed={() => {
              revise((v) => v + 1);
              refresh();
            }}
          />
        )}
      </main>
    </Sidebar>
  );
}
