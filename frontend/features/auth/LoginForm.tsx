"use client";
import { useState, type FormEvent } from "react";
import { api } from "../../app/api";
import { useSignedIn } from "../../shell/session";
import { Button, TextField } from "../../ui";
import styles from "./LoginForm.module.css";

const NAME_RULE = /^[\p{L}\p{N}_.-]{2,40}$/u;

/** Sign in and sign up on one page; the shell redirects to ?next= afterwards. */
export function LoginForm() {
  const signedIn = useSignedIn();
  const [register, setRegister] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const nameError = name && !NAME_RULE.test(name) ? "2–40 位，可用中文、字母、数字和 _ . -" : "";
  const passError = register && password && password.length < 8 ? "至少 8 位" : "";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || nameError || passError) return;
    setBusy(true);
    setError("");
    try {
      await api(register ? "/register" : "/login", { name, password });
      await signedIn();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <section className={styles.page}>
      <form className={styles.card} onSubmit={submit} noValidate>
        <h1 className={styles.title}>{register ? "开始记录" : "欢迎回来"}</h1>
        <p className={styles.lede}>用一句话的力气，留下此刻。</p>
        <TextField label="用户名" name="name" autoComplete="username" required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} error={nameError} placeholder="中文、字母、数字或 _ . -" />
        <TextField
          label="密码"
          name="password"
          type="password"
          autoComplete={register ? "new-password" : "current-password"}
          required
          maxLength={128}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={passError}
          placeholder="至少 8 位"
        />
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" loading={busy} disabled={!name || password.length < (register ? 8 : 1)} className={styles.submit}>
          {register ? "注册并开始" : "登录"}
        </Button>
        <button
          type="button"
          className={styles.switch}
          onClick={() => {
            setRegister(!register);
            setError("");
          }}
        >
          {register ? "已有账号，去登录" : "第一次来？创建账号"}
        </button>
      </form>
    </section>
  );
}
