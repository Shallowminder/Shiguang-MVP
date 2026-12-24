"""Discovery, materials, star map and the user-triggered AI entry.

Everything except POST /ai/run is local: shared words, user tags, confirmed
memories, dates and (when the local model is on) vectors. Every suggestion
carries the evidence it was made from; with too little evidence the answer is
an explicit empty list, never filler text.
"""

import re
from dataclasses import dataclass, field
from datetime import date
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select, text

from . import assist, prompts
from .context import tag_name, tags_for
from .db import Fact, Idea, IdeaNote, Link, Record, config
from .deps import DB, Me
from .dialogue import chat_data, prepare, respond
from .ideas import NODE, node_of
from .search import Query

router = APIRouter()
NONE_FOUND = "暂时没有发现足够明确的联系。"
DISABLED = "云端 AI 未启用。可以先读相关原文，把自己的理解写进点子库。"
SIMILAR = 0.62  # whole-entry cosine; below this BGE-M3 pairs are rarely related
PARTNERS = 10  # candidate partners per item when scanning everything
PER_ITEM, TOTAL_CHARS, MAX_ITEMS = 3000, 16000, 12  # what one AI call may send

STOP = set(
    (
        "今天 昨天 明天 前天 后天 最近 现在 刚才 刚刚 以前 以后 之前 之后 后来 当时 时候 有时 平时 早上 上午 中午 下午 晚上 "
        "今年 去年 明年 上周 下周 本周 周末 星期 时间 小时 分钟 一天 每天 整天 几天 一次 一下 一直 一起 一样 一些 一点 "
        "一个 一种 一件 一切 有点 有些 这个 那个 这些 那些 这样 那样 这么 那么 这种 那种 这里 那里 这次 那次 哪里 哪个 "
        "什么 怎么 怎样 为什么 如何 多少 我们 你们 他们 她们 它们 自己 别人 大家 有人 没有 不是 不会 不能 不想 不要 不用 "
        "不过 不知 不知道 就是 还是 但是 可是 然而 而且 并且 或者 因为 所以 如果 虽然 然后 于是 其实 可能 可以 应该 需要 "
        "能够 必须 觉得 感觉 感到 认为 以为 知道 发现 想到 希望 开始 继续 已经 正在 曾经 终于 突然 仍然 依然 总是 经常 "
        "只是 只有 只要 真的 确实 非常 特别 十分 比较 更加 越来越 很多 许多 好多 太多 事情 东西 地方 方面 问题 样子 "
        "进行 成为 出来 起来 下来 下去 过来 过去 回来 看到 听到 说到 写下 记录 记得 关于 对于 由于 通过 以及 其他 "
        "产生 很大 喜欢 吃饭 回家 睡觉 起床 出门 早饭 午饭 晚饭 心情 时光 生活 一整天 一个人 有一点 "
        "today yesterday tomorrow time work good really people things think thought feel because something "
        "the and for but not you your are was were with this that have has had from they she her him his its our out about just "
        "very what when then than there here will would could should can did does done been being into some any all more also"
    ).split()
)
# Single characters that never start or end a meaningful shared phrase.
EDGE = set("的了着吗呢吧啊么我你他她它也就都和与很又还把被从向给让这那个是在")
ASCII = re.compile(r"[a-z][a-z0-9+#]*|[0-9]+[a-z][a-z0-9]*")
CJK = re.compile(r"[\u3400-\u9fff]+")
SENTENCE = re.compile(r"[^。！？!?；;\n]+[。！？!?；;]*")


@dataclass
class Item:
    node: str
    kind: str
    id: str
    day: date
    text: str
    version: str
    tags: dict = field(default_factory=dict)  # casefold key -> display name
    memories: dict = field(default_factory=dict)

    def __post_init__(self):
        low = self.text.lower()
        self.low = low
        self.words = {w for w in ASCII.findall(low) if len(w) > 1 and w not in STOP}
        self.runs = CJK.findall(low)
        self.joined = "\n".join(self.runs)
        self.grams = {r[i : i + 2] for r in self.runs for i in range(len(r) - 1)}


def trim(term):
    """Strip function characters and stop words from the edges of a phrase."""
    while True:
        before = term
        term = term.strip("".join(EDGE))
        for w in STOP:
            if len(w) < len(term):
                if term.startswith(w):
                    term = term[len(w) :]
                if term.endswith(w):
                    term = term[: -len(w)]
        if term == before:
            return term if len(term) > 1 and term not in STOP else ""


def shared(a, b):
    """Maximal phrases both texts contain, plus shared English words."""
    found = set(a.words & b.words)
    for run in a.runs:
        i = 0
        while i < len(run) - 1:
            if run[i : i + 2] not in b.grams:
                i += 1
                continue
            j = i + 2
            while j < len(run) and run[i : j + 1] in b.joined:
                j += 1
            if term := trim(run[i:j]):
                found.add(term)
            i = j - 1 if j - i > 2 else j
    return [t for t in found if not any(t != o and t in o for o in found)]


def written(item, term):
    """The term as the user wrote it; matching itself ignores case."""
    at = item.low.find(term)
    if at < 0 or len(item.low) != len(item.text):
        return term
    return item.text[at : at + len(term)]


def strong(terms):
    return len(terms) >= 2 or any(
        len(t) >= (4 if t.isascii() else 3) for t in terms
    )


def sentences(content):
    return [s.strip() for s in SENTENCE.findall(content) if s.strip()]


def quote(item, terms):
    best, top = None, 0
    for s in sentences(item.text):
        n = sum(t in s.lower() for t in terms)
        if n > top:
            best, top = s[:200], n
    return best


def summary(item):
    return dict(
        node=item.node,
        kind=item.kind,
        id=item.id,
        date=item.day,
        excerpt=item.text[:120],
        tags=list(item.tags.values()),
    )


def load(db, owner):
    """Every record and idea of the account, with tags and confirmed memories."""
    items = []
    for r in db.scalars(select(Record).where(Record.user_id == owner)):
        items.append(Item(f"r:{r.id}", "record", r.id, r.record_date, r.content, r.version))
    notes = {}
    for iid, content in db.execute(
        select(IdeaNote.idea_id, IdeaNote.content)
        .where(IdeaNote.user_id == owner)
        .order_by(IdeaNote.created_at)
    ):
        notes.setdefault(iid, []).append(content)
    for i in db.scalars(select(Idea).where(Idea.user_id == owner)):
        moment = (i.occurred_at or i.created_at).astimezone(
            ZoneInfo(i.timezone or "Asia/Shanghai")
        )
        body = "\n".join([i.content, *notes.get(i.id, [])])
        items.append(Item(f"i:{i.id}", "idea", i.id, moment.date(), body, i.version))
    for column, kind in (("record_id", "record"), ("idea_id", "idea")):
        ids = [x.id for x in items if x.kind == kind]
        names = tags_for(db, owner, column, ids)
        for x in items:
            if x.kind == kind:
                x.tags = {n.casefold(): n for n in names[x.id]}
    facts = db.execute(
        select(Fact.record_id, Fact.fact_content).where(
            Fact.user_id == owner, Fact.confirmation_status == "confirmed"
        )
    )
    by_record = {x.id: x for x in items if x.kind == "record"}
    for rid, content in facts:
        by_record[rid].memories[content.strip().casefold()] = content.strip()
    items.sort(key=lambda x: (x.day, x.node))
    return items


def similarities(db, owner, targets):
    """Highest chunk-to-chunk cosine between each target and every other item."""
    if config.embedding_model == "off" or not targets:
        return {}
    rows = db.execute(
        text(
            """
            WITH v AS (
              SELECT 'r:' || record_id AS node, embedding FROM record_embeddings
              WHERE user_id = :u AND model = :m
              UNION ALL
              SELECT 'i:' || idea_id, embedding FROM idea_embeddings
              WHERE user_id = :u AND model = :m)
            SELECT a.node, b.node, max(1 - (a.embedding <=> b.embedding))
            FROM v a JOIN v b ON a.node <> b.node
            WHERE a.node = ANY(:t)
            GROUP BY a.node, b.node
            HAVING max(1 - (a.embedding <=> b.embedding)) >= :s
            """
        ),
        dict(u=owner, m=config.embedding_model, t=list(targets), s=SIMILAR),
    )
    found = {}
    for a, b, s in rows:
        found[frozenset((a, b))] = max(s, found.get(frozenset((a, b)), 0))
    return found


class Corpus:
    def __init__(self, items, sims):
        self.items, self.sims, self.df = items, sims, {}

    def common(self, term):
        """Words in most entries say nothing about one connection."""
        if len(self.items) < 8:
            return False
        if term not in self.df:
            self.df[term] = sum(term in x.low for x in self.items)
        return self.df[term] > len(self.items) * 0.6

    def evidence(self, a, b):
        terms = sorted(
            (t for t in shared(a, b) if not self.common(t)), key=len, reverse=True
        )[:6]
        tags = [a.tags[k] for k in sorted(a.tags.keys() & b.tags.keys())]
        memories = [a.memories[k] for k in sorted(a.memories.keys() & b.memories.keys())]
        sim = self.sims.get(frozenset((a.node, b.node)))
        if not (strong(terms) or tags or memories or sim):
            return None  # same day alone is not a connection
        score = 3 * len(tags) + 3 * len(memories) + 10 * (sim or 0)
        score += sum(min(len(t), 6) for t in terms)
        return dict(
            a=summary(a),
            b=summary(b),
            score=round(score, 3),
            evidence=dict(
                terms=[written(a, t) for t in terms],
                tags=tags,
                memories=memories,
                similarity=round(sim, 3) if sim else None,
                same_day=a.day == b.day,
                quotes={a.node: quote(a, terms), b.node: quote(b, terms)},
            ),
        )


def decided(db, owner):
    """Pairs the user already linked or ignored; never suggested again."""
    return {
        frozenset((node_of(link, "a"), node_of(link, "b")))
        for link in db.scalars(select(Link).where(Link.user_id == owner))
    }


def candidates(items, target=None):
    """Item pairs worth an exact comparison, found through an inverted index."""
    if target:
        return [(target, x) for x in items if x is not target]
    index = {}
    for n, x in enumerate(items):
        for key in x.grams | x.words | set(x.tags) | set(x.memories):
            index.setdefault(key, []).append(n)
    cap = max(3, len(items) * 0.6) if len(items) >= 8 else len(items)
    counts = {}
    for posting in index.values():
        if len(posting) > min(cap, 50):
            continue
        for i, p in enumerate(posting):
            for q in posting[i + 1 :]:
                counts[(p, q)] = counts.get((p, q), 0) + 1
    partners = {}
    for (p, q), n in counts.items():
        partners.setdefault(p, []).append((n, q))
        partners.setdefault(q, []).append((n, p))
    pairs = set()
    for p, found in partners.items():
        for _, q in sorted(found, reverse=True)[:PARTNERS]:
            pairs.add((min(p, q), max(p, q)))
    return [(items[p], items[q]) for p, q in pairs]


def discover(db, owner, items, target=None, limit=8, skip=None):
    skip = decided(db, owner) if skip is None else skip
    targets = [target.node] if target else [x.node for x in items]
    corpus = Corpus(items, similarities(db, owner, targets))
    pairs = candidates(items, target)
    for key in corpus.sims:  # vector neighbours need no shared word
        a, b = (next((x for x in items if x.node == n), None) for n in key)
        if a and b and (not target or target in (a, b)):
            pairs.append((a, b))
    found, seen = [], set()
    for a, b in pairs:
        key = frozenset((a.node, b.node))
        if key in skip or key in seen:
            continue
        seen.add(key)
        if target and b is target:
            a, b = b, a
        if hit := corpus.evidence(a, b):
            found.append(hit)
    found.sort(key=lambda h: h["score"], reverse=True)
    used, picked = {}, []
    for h in found:  # at most three suggestions per entry when scanning all
        ends = (h["a"]["node"], h["b"]["node"])
        if not target and any(used.get(n, 0) >= 3 for n in ends):
            continue
        for n in ends:
            used[n] = used.get(n, 0) + 1
        picked.append(h)
    return picked[:limit]


def find(items, node):
    item = next((x for x in items if x.node == node), None)
    if not item:
        raise HTTPException(404, "找不到这条记录或点子")
    return item


class DiscoverQuery(BaseModel):
    node: str | None = Field(default=None, pattern=NODE)
    limit: int = Field(default=8, ge=1, le=20)


@router.post("/explore/discover")
def discover_route(data: DiscoverQuery, db: DB, user: Me):
    items = load(db, user.id)
    target = find(items, data.node) if data.node else None
    if not target:
        items = items[-300:]  # whole-account scan covers the latest 300 entries
    found = discover(db, user.id, items, target, data.limit)
    return dict(items=found, message="" if found else NONE_FOUND)


class Selection(BaseModel):
    nodes: list[str] = Field(default=[], max_length=40)
    start: date | None = None
    end: date | None = None
    tags: list[str] = Field(default=[], max_length=10)
    question: str = Field(default="", max_length=400)

    def pick(self, items):
        for n in self.nodes:
            if not re.match(NODE, n):
                raise HTTPException(422, "节点格式无效")
        if self.start and self.end and self.start > self.end:
            raise HTTPException(422, "请检查日期范围")
        keys = {(tag_name(t) or "").casefold() for t in self.tags}
        if not (self.nodes or self.start or self.end or keys):
            raise HTTPException(422, "请先选择记录、点子、时间段或标签")
        chosen = set(self.nodes)
        for n in chosen:
            find(items, n)
        return [
            x
            for x in items
            if (not chosen or x.node in chosen)
            and (not self.start or x.day >= self.start)
            and (not self.end or x.day <= self.end)
            and keys <= set(x.tags)
        ]


def common(items, corpus):
    """Facts the selected entries share, and the entries that share none. No sentences are generated."""
    terms, names, tags, memories = {}, {}, {}, {}
    for i, a in enumerate(items):
        for b in items[i + 1 :]:
            for t in shared(a, b):
                if not corpus.common(t):
                    terms.setdefault(t, set()).update((a.node, b.node))
                    names.setdefault(t, written(a, t))
    for x in items:
        for k, name in x.tags.items():
            tags.setdefault(name, set()).add(x.node)
        for k, m in x.memories.items():
            memories.setdefault(m, set()).add(x.node)

    def rank(found):
        return [
            dict(text=k, nodes=sorted(v))
            for k, v in sorted(found.items(), key=lambda kv: (-len(kv[1]), -len(kv[0])))
            if len(v) > 1
        ][:12]

    terms = {names[t]: nodes for t, nodes in terms.items()}
    found = dict(terms=rank(terms), tags=rank(tags), memories=rank(memories))
    # Computed before rank() trims each list, so a large selection is never mislabelled.
    linked = {n for group in (terms, tags, memories) for v in group.values() if len(v) > 1 for n in v}
    return found, [x.node for x in items if x.node not in linked]


def questions(items, asked=""):
    """Only the user's own question and question sentences quoted verbatim."""
    found = [dict(text=asked.strip(), node=None)] if asked.strip() else []
    for x in items:
        for s in sentences(x.text):
            if s.endswith(("？", "?")):
                found.append(dict(text=s, node=x.node))
    return found[:12]


@router.post("/explore/materials")
def materials(data: Selection, db: DB, user: Me):
    items = load(db, user.id)
    chosen = data.pick(items)
    shown = chosen[:40]
    found, isolated = common(shown, Corpus(items, {}))
    empty = len(shown) < 2 or not any(found.values())
    return dict(
        items=[summary(x) | {"content": x.text} for x in shown],
        more=len(chosen) > 40,
        common=found,
        isolated=isolated if len(shown) > 1 else [],
        span=dict(first=shown[0].day, last=shown[-1].day) if shown else None,
        questions=questions(shown, data.question),
        message=NONE_FOUND if empty else "",
    )


class MapQuery(BaseModel):
    focus: str | None = Field(default=None, pattern=NODE)
    limit: int = Field(default=60, ge=5, le=120)


@router.post("/explore/map")
def star_map(data: MapQuery, db: DB, user: Me):
    items = load(db, user.id)
    links = list(db.scalars(select(Link).where(Link.user_id == user.id)))
    confirmed = [l for l in links if l.status == "confirmed"]
    skip = {frozenset((node_of(l, "a"), node_of(l, "b"))) for l in links}
    if data.focus:
        focus = find(items, data.focus)
        near = {focus.node}
        near |= {
            n
            for l in confirmed
            for n in (node_of(l, "a"), node_of(l, "b"))
            if focus.node in (node_of(l, "a"), node_of(l, "b"))
        }
        hits = discover(db, user.id, items, focus, data.limit, skip)
        near |= {h["b"]["node"] for h in hits}
        window = [x for x in items if x.node in near][: data.limit]
    else:
        window = items[-data.limit :]
        hits = discover(db, user.id, window, None, data.limit, skip)
    inside = {x.node for x in window}
    edges = [
        dict(
            id=l.id,
            a=node_of(l, "a"),
            b=node_of(l, "b"),
            kind="confirmed",
            label=l.label,
        )
        for l in confirmed
        if node_of(l, "a") in inside and node_of(l, "b") in inside
    ]
    edges += [
        dict(a=h["a"]["node"], b=h["b"]["node"], kind="suggested", evidence=h["evidence"])
        for h in hits
        if h["a"]["node"] in inside and h["b"]["node"] in inside
    ]
    nodes = [summary(x) | {"excerpt": x.text[:60]} for x in window]
    # The user's confirmed understandings, attached to the record they came from.
    room = max(0, data.limit - len(nodes))
    records = [x.id for x in window if x.kind == "record"]
    facts = db.scalars(
        select(Fact)
        .where(
            Fact.user_id == user.id,
            Fact.record_id.in_(records),
            Fact.confirmation_status == "confirmed",
        )
        .order_by(Fact.created_at.desc())
        .limit(min(room, data.limit // 4))
    ) if records and room else []
    for f in facts:
        nodes.append(
            dict(node=f"m:{f.id}", kind="memory", id=f.id, excerpt=f.fact_content[:60])
        )
        edges.append(dict(a=f"m:{f.id}", b=f"r:{f.record_id}", kind="source"))
    return dict(
        nodes=nodes,
        edges=edges,
        truncated=len(window) < (len(items) if not data.focus else len(near)),
    )


# ---------- user-triggered AI: preview what is sent, then run ----------


class Cite(BaseModel):
    index: int = Field(ge=0, strict=True)
    quote: str = Field(min_length=1, max_length=400)


class Point(BaseModel):
    text: str = Field(min_length=1, max_length=400)
    cites: list[Cite] = Field(min_length=1, max_length=4)


class Reflection(BaseModel):
    theme: str = Field(default="", max_length=80)
    quotes: list[Cite] = Field(default=[], max_length=8)
    inferences: list[Point] = Field(default=[], max_length=6)
    questions: list[Point] = Field(default=[], max_length=4)


class AIRequest(Selection):
    task: Literal["explore", "distill", "chat"]
    timezone: str = "Asia/Shanghai"
    key: str | None = Field(default=None, max_length=64)


def plan(db, owner, data):
    """Exactly what a run would send. Shared by preview and run."""
    if data.task == "chat":
        if not data.question.strip():
            raise HTTPException(422, "请先写下想问的问题")
        query = Query(q=data.question, timezone=data.timezone)
        hits, items, _, _, sources = prepare(db, owner, query)
        sent = chat_data(query, sources)
        # List everything chat_data sends: each snippet and the confirmed memories attached to it.
        shown = []
        for x, s in zip(items, sources):
            shown.append(
                dict(node=f"r:{x['id']}", kind="record", date=x["record_date"], text=x["quote"])
            )
            shown += [
                dict(node=f"m:{f['id']}", kind="memory", date=x["record_date"], text=f["fact_content"])
                for f in s["facts"]
            ]
        return dict(
            prompt=prompts.ANSWER,
            data=sent,
            records={x["id"]: x["version"] for x in items},
            ideas={},
            materials=shown,
            truncated=False,
            items=None,
        )
    items = load(db, owner)
    chosen = data.pick(items)
    if not chosen:
        raise HTTPException(422, "所选范围内没有记录或点子")
    sent, budget, truncated = [], TOTAL_CHARS, len(chosen) > MAX_ITEMS
    for x in chosen[:MAX_ITEMS]:
        body = x.text[: min(PER_ITEM, budget)]
        truncated |= len(body) < len(x.text)
        budget -= len(body)
        if body:
            sent.append((x, body))
    return dict(
        prompt=prompts.EXPLORE if data.task == "explore" else prompts.DISTILL,
        data=dict(
            question=data.question.strip(),
            materials=[
                dict(
                    index=n,
                    kind="日记" if x.kind == "record" else "点子",
                    date=x.day.isoformat(),
                    text=body,
                )
                for n, (x, body) in enumerate(sent)
            ],
        ),
        records={x.id: x.version for x, _ in sent if x.kind == "record"},
        ideas={x.id: x.version for x, _ in sent if x.kind == "idea"},
        materials=[
            dict(node=x.node, kind=x.kind, date=x.day, text=body) for x, body in sent
        ],
        truncated=truncated,
        items=(items, [x for x, _ in sent]),
    )


def key_of(p, task):
    return assist.key_for(task, p["prompt"], p["data"], p["records"], p["ideas"])


@router.post("/ai/preview")
def preview(data: AIRequest, db: DB, user: Me):
    p = plan(db, user.id, data)
    key = key_of(p, data.task)
    enabled = config.ai_provider != "mock"
    return dict(
        task=data.task,
        enabled=enabled,
        question=data.question.strip(),
        materials=p["materials"],
        chars=sum(len(m["text"]) for m in p["materials"]) + len(data.question),
        truncated=p["truncated"],
        cached=bool(enabled and assist.cached(db, user.id, key)),
        key=key,
    )


def verified(output, sent):
    """Keep only citations that are verbatim in the text that was sent."""
    dropped = 0

    def cite(c):
        nonlocal dropped
        if c.index < len(sent) and c.quote.strip() and c.quote in sent[c.index][1]:
            x = sent[c.index][0]
            return dict(node=x.node, date=x.day, quote=c.quote)
        dropped += 1
        return None

    def points(items):
        kept = []
        for p in items:
            cites = [c for c in map(cite, p.cites) if c]
            if cites:
                kept.append(dict(text=p.text, cites=cites))
        return kept

    quotes = [c for c in map(cite, output.quotes) if c]
    inferences, asks = points(output.inferences), points(output.questions)
    return quotes, inferences, asks, dropped


@router.post("/ai/run")
def run(data: AIRequest, db: DB, user: Me):
    p = plan(db, user.id, data)
    if data.key and data.key != key_of(p, data.task):
        raise HTTPException(409, "资料已变化，请重新预览后再发送")
    if data.task == "chat":
        return respond(db, user.id, Query(q=data.question, timezone=data.timezone))
    if config.ai_provider == "mock":
        return dict(task=data.task, enabled=False, message=DISABLED)
    items, sent_items = p["items"]
    sent = list(zip(sent_items, (m["text"] for m in p["data"]["materials"])))
    output, reused = assist.generate(
        db, user.id, data.task, p["prompt"], p["data"], Reflection, p["records"], p["ideas"]
    )
    quotes, inferences, asks, dropped = verified(output, sent)
    useful = bool(quotes or inferences or asks)
    return dict(
        task=data.task,
        enabled=True,
        reused=reused,
        theme=output.theme if useful else "",
        quotes=quotes,
        evidence=common(sent_items, Corpus(items, {}))[0],
        inferences=inferences,
        questions=asks,
        dropped=dropped,
        message="" if useful else "AI 没有给出能在原文中核对的结果。",
    )
