import type { Entry } from "./api";

// Everything here is deterministic text matching in the browser. No requests.

export type Source = {
  id: string;
  date: string;
  quote: string;
  gone?: boolean;
};
export type Indexed = { row: Entry; text: string; terms: Set<string> };
export type Match = { row: Entry; terms: string[]; quote: string };
export type Pair = { key: string; a: Source; b: Source; terms: string[] };
export type Prompt = { angle: string; question: string; cites: Source[] };
export type Analysis = {
  themes: string[];
  observation: string;
  sources: Source[];
  prompts: Prompt[];
  distilled: Source[];
};

const STOP = new Set(
  (
    "今天 昨天 明天 前天 后天 最近 现在 刚才 刚刚 以前 以后 之前 之后 后来 当时 时候 有时 平时 早上 上午 中午 下午 晚上 " +
    "今年 去年 明年 上周 下周 本周 周末 星期 时间 小时 分钟 一天 每天 整天 几天 一次 一下 一直 一起 一样 一些 一点 " +
    "一个 一种 一件 一切 有点 有些 这个 那个 这些 那些 这样 那样 这么 那么 这种 那种 这里 那里 这次 那次 哪里 哪个 " +
    "什么 怎么 怎样 为什么 如何 多少 我们 你们 他们 她们 它们 自己 别人 大家 有人 没有 不是 不会 不能 不想 不要 不用 " +
    "不过 不知 不知道 就是 还是 但是 可是 然而 而且 并且 或者 因为 所以 如果 虽然 然后 于是 其实 可能 可以 应该 需要 " +
    "能够 必须 觉得 感觉 感到 认为 以为 知道 发现 想到 希望 开始 继续 已经 正在 曾经 终于 突然 仍然 依然 总是 经常 " +
    "只是 只有 只要 真的 确实 非常 特别 十分 比较 更加 越来越 很多 许多 好多 太多 事情 东西 地方 方面 问题 样子 " +
    "进行 成为 出来 起来 下来 下去 过来 过去 回来 看到 听到 说到 写下 记录 记得 关于 对于 由于 通过 以及 其他 " +
    "产生 很大 喜欢 吃饭 回家 睡觉 起床 出门 早饭 午饭 晚饭 心情 时光 生活 不知不觉 与此同时 " +
    "星期一 星期二 星期三 星期四 星期五 星期六 星期日 星期天 " +
    "today yesterday tomorrow time work good really people things think thought feel because something " +
    "the and for but not you your are was were with this that have has had from they she her him his its our out about just " +
    "very what when then than there here will would could should can did does done been being into some any all more also " +
    "is am be to of in on at it as an or if so we me my he by do no up go got get"
  ).split(" "),
);
const COUNTED =
  /^[\d一二三四五六七八九十百千两几半每这那某上下]+[个天次点年月日周号些种件条位段遍]?$/;
const segmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter("zh-CN", { granularity: "word" })
    : null;

// ASCII-only folding keeps offsets identical to the original text.
function fold(text: string) {
  return text.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

export function indexText(row: Entry): Indexed {
  const text = fold(row.content);
  const words: string[] = segmenter
    ? Array.from(segmenter.segment(text))
        .filter((s) => s.isWordLike)
        .map((s) => s.segment)
    : text.match(/[a-z0-9]+|[\u3400-\u9fff]+/g) || [];
  return {
    row,
    text,
    terms: new Set(
      words.filter((w) => w.length > 1 && !STOP.has(w) && !COUNTED.test(w)),
    ),
  };
}

// "人工" + "智能" is one piece of evidence when both texts say "人工智能".
function fuse(terms: string[], texts: string[]): string[] {
  const list = [...terms].sort((a, b) => b.length - a.length).slice(0, 8);
  for (const a of list)
    for (const b of list) {
      if (a === b || !texts.every((t) => t.includes(a + b))) continue;
      return fuse(
        [a + b, ...list.filter((t) => t !== a && t !== b && t !== a + b)],
        texts,
      );
    }
  // "智能" adds nothing once "人工智能" is already counted.
  return list.filter((t) => !list.some((o) => o !== t && o.includes(t)));
}

// Words present in most records say little about a specific connection.
function commonTerms(items: Indexed[]) {
  const counts = new Map<string, number>();
  if (items.length < 8) return new Set<string>();
  for (const item of items)
    for (const t of item.terms) counts.set(t, (counts.get(t) || 0) + 1);
  return new Set(
    [...counts].filter(([, n]) => n > items.length * 0.6).map(([t]) => t),
  );
}

function shared(a: Indexed, b: Indexed, common: Set<string>) {
  const terms = [...a.terms].filter((t) => b.terms.has(t) && !common.has(t));
  return terms.length ? fuse(terms, [a.text, b.text]) : [];
}
// Long texts share ordinary words by chance, so they need more evidence.
function enough(terms: string[], a: Indexed, b: Indexed) {
  if (terms.some((t) => t.length >= (/^[a-z0-9]+$/.test(t) ? 6 : 4)))
    return true;
  return terms.length >= (Math.min(a.terms.size, b.terms.size) > 20 ? 3 : 2);
}
function score(terms: string[]) {
  return terms.reduce((n, t) => n + Math.min(t.length, 6), 0);
}

/** Verbatim slices of the text, at most 200 characters each. */
export function sentences(content: string): string[] {
  return (content.match(/[^。！？!?；;\n]+[。！？!?；;]*/g) || [])
    .flatMap((s) => s.trim().match(/[\s\S]{1,200}/g) || [])
    .filter((s) => s.trim());
}
function quote(item: Indexed, terms: string[]) {
  let best = "",
    top = -1;
  for (const s of sentences(item.row.content)) {
    const text = fold(s);
    const n = terms.filter((t) => text.includes(t)).length;
    if (n > top) {
      best = s;
      top = n;
    }
  }
  return best;
}
function cite(item: Indexed, terms: string[]): Source {
  return {
    id: item.row.id,
    date: item.row.record_date,
    quote: quote(item, terms),
  };
}
// Show a term with the capitalisation used in the source.
function display(item: Indexed, term: string) {
  const at = item.text.indexOf(term);
  return at < 0 ? term : item.row.content.slice(at, at + term.length);
}

export function findRelated(content: string, items: Indexed[]): Match[] {
  if (content.trim().length < 12) return [];
  const draft = indexText({ content } as Entry);
  const common = commonTerms(items);
  return items
    .map((item) => ({ item, terms: shared(draft, item, common) }))
    .filter((m) => enough(m.terms, draft, m.item))
    .sort((a, b) => score(b.terms) - score(a.terms))
    .slice(0, 4)
    .map(({ item, terms }) => ({
      row: item.row,
      terms: terms.map((t) => display(item, t)),
      quote: quote(item, terms),
    }));
}

function byDate(a: Indexed, b: Indexed) {
  return (
    a.row.record_date.localeCompare(b.row.record_date) ||
    a.row.id.localeCompare(b.row.id)
  );
}
export function setKey(ids: string[]) {
  return [...ids].sort().join(":");
}

/** Suggested connections, strongest first and at most three per record. */
export function suggestPairs(items: Indexed[]): Pair[] {
  const common = commonTerms(items);
  const list = [...items].sort(byDate);
  const found: { a: Indexed; b: Indexed; terms: string[] }[] = [];
  list.forEach((a, i) => {
    for (const b of list.slice(i + 1)) {
      const terms = shared(a, b, common);
      if (enough(terms, a, b)) found.push({ a, b, terms });
    }
  });
  const used = new Map<string, number>();
  return found
    .sort((x, y) => score(y.terms) - score(x.terms))
    .filter(({ a, b }) => {
      const m = used.get(a.row.id) || 0,
        n = used.get(b.row.id) || 0;
      if (m >= 3 || n >= 3) return false;
      used.set(a.row.id, m + 1);
      used.set(b.row.id, n + 1);
      return true;
    })
    .map(({ a, b, terms }) => ({
      key: setKey([a.row.id, b.row.id]),
      a: cite(a, terms),
      b: cite(b, terms),
      terms: terms.map((t) => display(a, t)),
    }));
}

/** Template questions and extracted quotes, only for shared content. */
export function analyze(selected: Indexed[]): Analysis | null {
  const items = [...selected].sort(byDate);
  const where = new Map<string, number[]>();
  items.forEach((item, i) =>
    item.terms.forEach((t) => where.set(t, [...(where.get(t) || []), i])),
  );
  const groups = new Map<string, string[]>();
  for (const [term, at] of where)
    if (at.length > 1) {
      const key = at.join(",");
      groups.set(key, [...(groups.get(key) || []), term]);
    }
  const themes = [...groups]
    .flatMap(([key, terms]) => {
      const members = key.split(",").map((i) => items[Number(i)]);
      return fuse(
        terms,
        members.map((m) => m.text),
      ).map((term) => ({ term, members, name: display(members[0], term) }));
    })
    .sort(
      (a, b) =>
        b.members.length - a.members.length || b.term.length - a.term.length,
    )
    .slice(0, 5);
  if (!themes.length) return null;

  const [main, second] = themes;
  const x = "「" + main.name + "」";
  const cites = main.members.map((m) => cite(m, [main.term]));
  const first = cites[0],
    last = cites[cites.length - 1];
  const spans = first.date !== last.date;
  const prompts: Prompt[] = [
    {
      angle: "共同点",
      question: `有 ${cites.length} 条记录提到${x}。每一次，它对你来说是同一件事吗？`,
      cites,
    },
    {
      angle: spans ? "变化" : "对照",
      question: spans
        ? `从 ${first.date} 到 ${last.date}，你写到${x}时，有什么变了，什么还在？`
        : `把这两段关于${x}的话放在一起读，哪一段更接近你现在的想法？`,
      cites: [first, last],
    },
  ];
  const turning = main.members
    .flatMap((m) =>
      sentences(m.row.content)
        .filter((s) => /但是|不过|可是|然而|以前|后来/.test(s))
        .map((s) => ({ id: m.row.id, date: m.row.record_date, quote: s })),
    )
    .slice(0, 2);
  if (turning.length)
    prompts.push({
      angle: "转折",
      question: "这里出现了转折或今昔对照。转折的两边，各有什么是你在意的？",
      cites: turning,
    });
  const both = second && items.find((m) =>
    [main, second].every((t) => t.members.includes(m)),
  );
  if (second && both)
    prompts.push({
      angle: "联系",
      question: `${x}和「${second.name}」出现在同一条记录里。它们之间有关系，还是只是碰巧？`,
      cites: [cite(both, [main.term]), cite(both, [second.term])].filter(
        (s, i, all) => !i || s.quote !== all[0].quote,
      ),
    });
  const without = items.filter((m) => !main.members.includes(m));
  if (without.length)
    prompts.push({
      angle: "差异",
      question: `这里没有找到${x}。是什么让你把它和其他记录放在一起？`,
      cites: without.slice(0, 2).map((m) => cite(m, [])),
    });
  prompts.push({
    angle: "下一步",
    question: `如果围绕${x}只做一件小事，你想先试什么？`,
    cites: [last],
  });

  const terms = themes.map((t) => t.term);
  return {
    themes: themes.map((t) => t.name),
    observation:
      `所选 ${items.length} 条记录中，有 ${cites.length} 条提到${x}` +
      (spans ? `，日期从 ${first.date} 到 ${last.date}。` : "。"),
    sources: cites,
    prompts,
    distilled: items
      .filter((m) => themes.some((t) => t.members.includes(m)))
      .map((m) => cite(m, terms))
      .slice(0, 6),
  };
}
