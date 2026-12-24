"use client";
import { createContext, useContext } from "react";

export type Me = { id: string; name: string };
export type Session = {
  me: Me;
  /** "mock" | "deepseek": only decides whether AI entry points exist. Never shown to the user. */
  provider: string;
  signOut: () => Promise<void>;
};

export const SessionContext = createContext<Session | null>(null);

/** Current account. Only available inside signed-in pages (the shell guarantees it). */
export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error("useSession outside the signed-in shell");
  return s;
}

/** Called by the login page after a successful sign-in so the shell reloads the account. */
export const AuthContext = createContext<() => Promise<void>>(async () => {});
export function useSignedIn() {
  return useContext(AuthContext);
}
