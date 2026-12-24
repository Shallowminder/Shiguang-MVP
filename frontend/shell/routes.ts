/** Bottom navigation and which paths count as "reading pages" (dimmed sky, bottom scrim). */
export const NAV = [
  { href: "/", label: "写下此刻", match: (p: string) => p === "/" },
  { href: "/records", label: "时光记录", match: (p: string) => p.startsWith("/records") },
  { href: "/ideas", label: "点子库", match: (p: string) => p.startsWith("/ideas") },
  { href: "/explore", label: "探索", match: (p: string) => p.startsWith("/explore") },
  { href: "/chat", label: "记忆对话", match: (p: string) => p.startsWith("/chat") },
] as const;

export const PUBLIC_PATHS = ["/login"];

export function isReadingPage(path: string) {
  return !(path === "/" || path === "/login" || path.startsWith("/explore/map"));
}
