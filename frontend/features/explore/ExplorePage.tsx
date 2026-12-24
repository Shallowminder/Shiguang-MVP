"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import { Discover } from "./Discover";
import { Essay } from "./Essay";
import { Picker } from "./Picker";
import { readExplore, writeExplore, type ExploreState } from "./url";
import styles from "./Explore.module.css";

/** /explore: system discovery, the user's own selection, and the four-layer reading of a selection. */
export function ExplorePage() {
  const params = useSearchParams();
  const router = useRouter();
  const key = params.toString();
  const s = useMemo(() => readExplore(new URLSearchParams(key)), [key]);
  /** replace for edits inside one view; push when moving between views so 返回 works. */
  const go = useCallback(
    (next: Partial<ExploreState>, push = false) => {
      // Read the live address: debounced fields call this later, after other params changed.
      const now = readExplore(new URLSearchParams(window.location.search));
      const url = writeExplore({ ...now, ...next });
      if (push) router.push(url, { scroll: true });
      else router.replace(url, { scroll: false });
    },
    [router],
  );
  const reading = s.ids.length > 0 && !s.pick;
  const tab = s.pick || reading ? "pick" : "found";

  return (
    <section className="leaf">
      <div className={`spread ${styles.head}`}>
        <h1 className={styles.title}>探索</h1>
        <div>
          <nav className={styles.tabs} aria-label="探索方式">
            <Link href="/explore" aria-current={tab === "found" ? "page" : undefined}>
              系统发现
            </Link>
            <Link href={writeExplore({ ...s, pick: true })} aria-current={tab === "pick" ? "page" : undefined}>
              自己选
            </Link>
            <Link href="/explore/map">星图</Link>
          </nav>
          <p className={styles.lede}>
            {tab === "found"
              ? "系统在你全部的日记和点子里找到的相关经历，每组都写明依据。不调用 AI。"
              : reading
                ? "把选中的几段放在一起读：原文、它们的联系、值得想的问题，最后由你决定要不要请 AI 深入。"
                : "从全部日记和点子里挑几段放在一起看，可以写下你想问的问题。"}
          </p>
        </div>
      </div>
      {tab === "found" ? <Discover /> : reading ? <Essay s={s} go={go} /> : <Picker s={s} go={go} />}
    </section>
  );
}
