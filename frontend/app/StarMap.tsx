import { useMemo, useState } from "react";
import type { Entry } from "./api";
import { Cite } from "./Cite";
import type { Decision } from "./exploreStore";
import { suggestPairs, type Indexed, type Pair } from "./match";
import styles from "./Explore.module.css";

type Status = Decision["status"] | "suggested";
type Edge = Pair & { status: Status };
const names: Record<Status, string> = {
  suggested: "系统建议",
  confirmed: "你已认可",
  ignored: "已忽略",
};
const W = 640,
  H = 420;

export function StarMap({
  items,
  rows,
  links,
  decide,
  open,
}: {
  items: Indexed[];
  rows: Entry[];
  links: Decision[];
  decide: (pair: Pair, status: Decision["status"] | null) => void;
  open: (id: string) => void;
}) {
  const [active, select] = useState("");
  const suggested = useMemo(() => suggestPairs(items), [items]);
  const known = new Set(links.map((l) => l.key));
  const edges: Edge[] = [
    ...suggested
      .filter((p) => !known.has(p.key))
      .map((p) => ({ ...p, status: "suggested" as const })),
    ...links.filter((l) => l.status === "confirmed"),
  ];
  const ignored: Edge[] = links.filter((l) => l.status === "ignored");

  // Confirmed records stay on the map even when they are no longer loaded.
  const dots = new Map<string, { id: string; date: string; text: string }>();
  for (const e of edges)
    for (const s of [e.a, e.b])
      dots.set(s.id, { id: s.id, date: s.date, text: s.quote });
  for (const r of rows)
    dots.set(r.id, {
      id: r.id,
      date: r.record_date,
      text: r.content.trim().slice(0, 80),
    });
  const nodes = [...dots.values()]
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .map((n, i, all) => {
      const r = Math.sqrt((i + 0.5) / all.length),
        angle = i * 2.39996;
      return {
        ...n,
        x: Math.round(W / 2 + Math.cos(angle) * r * (W / 2 - 40)),
        y: Math.round(H / 2 + Math.sin(angle) * r * (H / 2 - 36)),
      };
    });
  const at = new Map(nodes.map((n) => [n.id, n]));
  const chosen = at.get(active);
  const touches = (e: Edge) => e.a.id === active || e.b.id === active;
  const near = new Set(
    edges.filter(touches).flatMap((e) => [e.a.id, e.b.id]),
  );
  const visible = chosen ? edges.filter(touches) : edges;

  function link(e: Edge) {
    return (
      <li key={e.key} className={styles.link} data-status={e.status}>
        <div className={styles.linkHead}>
          <strong>{names[e.status]}</strong>
          <small>共同提到：{e.terms.join("、")}</small>
        </div>
        <Cite source={e.a} rows={rows} open={open} />
        <Cite source={e.b} rows={rows} open={open} />
        <div className={styles.actions}>
          {e.status === "suggested" ? (
            <>
              <button type="button" onClick={() => decide(e, "confirmed")}>
                认可关联
              </button>
              <button type="button" onClick={() => decide(e, "ignored")}>
                忽略
              </button>
            </>
          ) : (
            <button type="button" onClick={() => decide(e, null)}>
              {e.status === "confirmed" ? "撤回认可" : "恢复为建议"}
            </button>
          )}
        </div>
      </li>
    );
  }

  if (!nodes.length)
    return <p className={styles.quiet}>写下记录后，它们会成为这里的星。</p>;
  return (
    <>
      <p className={styles.quiet}>
        每颗星是一条记录。虚线是本机按相同词语给出的建议，实线是你认可的关联。
      </p>
      <svg
        className={styles.map}
        viewBox={`0 0 ${W} ${H}`}
        role="group"
        aria-label="记录星图"
      >
        {edges.map((e) => {
          const a = at.get(e.a.id),
            b = at.get(e.b.id);
          if (!a || !b) return null;
          return (
            <line
              key={e.key}
              className={styles.edge}
              data-status={e.status}
              data-dim={!!chosen && !touches(e)}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
            />
          );
        })}
        {nodes.map((n) => {
          const toggle = () => select(active === n.id ? "" : n.id);
          return (
            <g
              key={n.id}
              className={styles.node}
              data-dim={!!chosen && active !== n.id && !near.has(n.id)}
              role="button"
              tabIndex={0}
              aria-pressed={active === n.id}
              aria-label={n.date + " " + n.text.slice(0, 24)}
              onClick={toggle}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                toggle();
              }}
            >
              <title>{n.date + " " + n.text.slice(0, 40)}</title>
              <circle className={styles.hit} cx={n.x} cy={n.y} r={22} />
              <circle
                className={styles.dot}
                cx={n.x}
                cy={n.y}
                r={active === n.id ? 7 : 4.5}
              />
              {(active === n.id || near.has(n.id)) && (
                <text x={n.x} y={n.y - 13} textAnchor="middle">
                  {n.date.slice(5)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {chosen && (
        <div className={styles.chosen}>
          <time dateTime={chosen.date}>{chosen.date}</time>
          <p>{chosen.text}</p>
          <div className={styles.actions}>
            <button type="button" onClick={() => open(chosen.id)}>
              打开这条记录
            </button>
            <button type="button" onClick={() => select("")}>
              查看全部关联
            </button>
          </div>
        </div>
      )}
      <h3>{chosen ? "这条记录的关联" : "全部关联"}</h3>
      {visible.length ? (
        <ul>{visible.map(link)}</ul>
      ) : (
        <p className={styles.quiet}>暂时没有足够的共同内容。</p>
      )}
      {ignored.length > 0 && (
        <details className={styles.details}>
          <summary>已忽略的关联（{ignored.length}）</summary>
          <ul>{ignored.map(link)}</ul>
        </details>
      )}
    </>
  );
}
