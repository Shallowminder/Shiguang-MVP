"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, bindAccount } from "../app/api";
import { Logo, ToastProvider, Loading } from "../ui";
import { WriteProvider } from "../features/write/WriteStore";
import { invalidateRecords } from "../features/records/cache";
import { AccountMenu } from "./AccountMenu";
import { Nav } from "./Nav";
import { Sky } from "./Sky";
import { AuthContext, SessionContext, type Me, type Session } from "./session";
import { PUBLIC_PATHS, isReadingPage } from "./routes";
import styles from "./Shell.module.css";

/**
 * Persistent app frame in the root layout: it is mounted once, so the sky, the session,
 * the toast stack and the unsaved draft survive every page change.
 */
export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname() || "/";
  const router = useRouter();
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [provider, setProvider] = useState("");
  const [error, setError] = useState("");
  const isPublic = PUBLIC_PATHS.includes(path);

  const load = useCallback(async () => {
    setError("");
    try {
      const [who, mode] = await Promise.all([api<Me | null>("/me"), api<{ provider: string }>("/mode")]);
      bindAccount(who?.id || "");
      setProvider(mode.provider);
      setMe(who && who.id ? who : null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
    // Another tab signed in or out: this tab's account binding is stale.
    const onStorage = (e: StorageEvent) => {
      if (e.key === "shiguang.authChanged") location.replace("/");
    };
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    addEventListener("storage", onStorage);
    addEventListener("pageshow", onShow);
    return () => {
      removeEventListener("storage", onStorage);
      removeEventListener("pageshow", onShow);
    };
  }, [load]);

  useEffect(() => {
    if (me === null && !isPublic) router.replace("/login" + (path !== "/" ? "?next=" + encodeURIComponent(path + location.search) : ""));
    if (me && isPublic) {
      const next = new URLSearchParams(location.search).get("next");
      router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : "/");
    }
  }, [me, isPublic, path, router]);

  const signOut = useCallback(async () => {
    await api("/logout", {});
    invalidateRecords();
    bindAccount("");
    setMe(null);
  }, []);

  const session = useMemo<Session | null>(() => (me ? { me, provider, signOut } : null), [me, provider, signOut]);

  let body: ReactNode;
  if (error)
    body = (
      <div className={styles.status} role="alert">
        <p>{error}</p>
        <button type="button" onClick={load}>
          重试
        </button>
      </div>
    );
  else if (me === undefined || (me === null) !== isPublic) body = <div className={styles.status}><Loading /></div>;
  else if (isPublic) body = <AuthContext.Provider value={load}>{children}</AuthContext.Provider>;
  else
    body = (
      <SessionContext.Provider value={session}>
        <WriteProvider key={me!.id} owner={me!.id}>
          {children}
        </WriteProvider>
      </SessionContext.Provider>
    );

  const reading = isReadingPage(path);
  return (
    <ToastProvider>
      <Sky dim={reading} />
      <header className={styles.brandbar}>
        <Link href="/" className={styles.brand} aria-label="拾光，写下此刻">
          <span className={styles.mark}>
            <Logo size={26} label="" />
          </span>
          <span className={styles.word}>拾光</span>
        </Link>
        {me && !isPublic && <AccountMenu name={me.name} onSignOut={signOut} />}
      </header>
      <main className={styles.main} id="main">
        {body}
      </main>
      {me && !isPublic && <div className={styles.scrimTop} aria-hidden="true" />}
      {reading && me && <div className={styles.scrim} aria-hidden="true" />}
      {me && !isPublic && <Nav path={path} />}
    </ToastProvider>
  );
}
