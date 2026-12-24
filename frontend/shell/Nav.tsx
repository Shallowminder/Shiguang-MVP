import Link from "next/link";
import { NAV } from "./routes";
import styles from "./Shell.module.css";

/** Five text items on the planet horizon. Fades while the user is typing (body.typing). */
export function Nav({ path }: { path: string }) {
  return (
    <nav className={styles.nav} aria-label="主导航">
      {NAV.map((n) => (
        <Link key={n.href} href={n.href} aria-current={n.match(path) ? "page" : undefined}>
          {n.label}
        </Link>
      ))}
    </nav>
  );
}
