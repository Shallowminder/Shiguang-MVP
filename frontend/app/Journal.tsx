"use client";
import Link from "next/link";
import { Chat } from "./Chat";
import { Memory } from "./Memory";
import { Detail } from "./Detail";
import { useState, useEffect, FormEvent } from "react";
import {
  Orbit,
  LogOut,
  LockKeyhole,
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
} from "lucide-react";
import { api, today, Entry } from "./api";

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
  const [rows, list] = useState<Entry[]>([]),
    [end, finish] = useState(false);
  const [value, write] = useState(""),
    [date, day] = useState(today),
    [busy, wait] = useState(false);
  const [selected, open] = useState("");
  const [revision, revise] = useState(0);
  const privacy =
    provider === "mock"
      ? "本地演示 · Mock 规则提取和回答，记录不会发送给 DeepSeek。"
      : "保存或重试时，原文和日期将发送至 DeepSeek。提问时将发送问题和检索到的片段。";
  function fail(e: Error) {
    error(e.message);
  }
  async function refresh(offset = 0) {
    try {
      const data = await api<Entry[]>("/records?offset=" + offset);
      list((old) => (offset ? [...old, ...data] : data));
      finish(data.length < 30);
    } catch (e) {
      fail(e as Error);
    }
  }
  useEffect(() => {
    api("/mode")
      .then((v) => mode(v.provider))
      .catch(fail);
    api("/me")
      .then((v) => {
        setUser(v.name);
        if (section < 2) refresh();
      })
      .catch(() => setUser(""));
  }, [section]);
  async function save() {
    if (!value.trim() || busy || !date) return;
    wait(true);
    error("");
    try {
      const r = await api<Entry>("/records", {
        content: value,
        record_date: date,
      });
      write("");
      day(today());
      refresh();
      open(r.id);
    } catch (e) {
      fail(e as Error);
    } finally {
      wait(false);
    }
  }
  if (!provider || user === null)
    return <main className="p-20 text-center">{err || "正在打开拾光…"}</main>;
  if (!user) return <Login privacy={privacy} />;
  return (
    <>
      <header>
        <div>
          {logo}
          <nav>
            {["首页", "我的记录", "我的记忆", "记忆对话"].map((name, i) => (
              <Link
                key={i}
                className={section === i ? "active" : ""}
                href={["/", "/records", "/memory", "/chat"][i]}
              >
                {name}
              </Link>
            ))}
          </nav>
          <button
            className="account"
            title="退出登录"
            onClick={async () => {
              await api("/logout", {});
              location.replace("/");
            }}
          >
            <span>{user.slice(0, 1)}</span>
            <LogOut size={17} />
          </button>
        </div>
      </header>
      <main className={section ? "workspace archive" : "workspace home"}>
        {section === 0 && (
          <>
            <div className="hero">
              <div className="relative">
                <p className="flex gap-2 items-center">
                  <span className="rule" />
                  {new Date().toLocaleDateString("zh-CN", {
                    year: "numeric",
                    month: "long",
                    day: "numeric",
                    weekday: "long",
                  })}
                </p>
                <h1>此刻，想记下什么？</h1>
              </div>
            </div>
            <section className="paper compose">
              <textarea
                disabled={busy}
                maxLength={12000}
                value={value}
                onChange={(e) => write(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") save();
                }}
                placeholder="一件小事，一个念头，或是此刻的心情…"
                aria-label="记录正文"
              />
              <div className="flex items-center gap-4">
                <input
                  aria-label="记录日期"
                  type="date"
                  value={date}
                  onChange={(e) => day(e.target.value)}
                />
                <small className="ml-auto">{value.length} 字</small>
                <button
                  className="primary"
                  onClick={save}
                  disabled={busy || !date || !value.trim()}
                >
                  {busy ? "保存中" : "保存记录"} <ArrowUpRight size={16} />
                </button>
              </div>
            </section>
          </>
        )}
        <small className="notice">
          <LockKeyhole size={14} />
          {privacy}
        </small>
        {err && <p role="alert">{err}</p>}
        {section < 2 && (
          <>
            <div className="headline">
              <h2>{section ? "我的记录" : "最近记录"}</h2>
              {!section && (
                <Link href="/records">
                  查看全部 <ChevronRight size={15} />
                </Link>
              )}
            </div>
            {(section ? rows : rows.slice(0, 4)).map((r) => (
              <button className="row" key={r.id} onClick={() => open(r.id)}>
                <time>{r.record_date}</time>
                <span className="line-clamp-2">{r.content}</span>
                <ChevronRight size={17} />
              </button>
            ))}
            {!rows.length && (
              <p className="py-8">写下的第一条记录，会出现在这里。</p>
            )}
            {section === 1 && !end && (
              <button className="link" onClick={() => refresh(rows.length)}>
                更早的记录
              </button>
            )}
          </>
        )}
        {section === 3 && <Chat key={revision} open={open} />}
        {section === 2 && <Memory key={revision} open={open} />}
        {selected && (
          <Detail
            key={selected}
            id={selected}
            close={() => open("")}
            open={open}
            changed={() => {
              revise((v) => v + 1);
              if (section < 2) refresh();
            }}
          />
        )}
      </main>
    </>
  );
}
