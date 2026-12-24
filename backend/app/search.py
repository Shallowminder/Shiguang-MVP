import re
from datetime import date
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import or_, select

from . import vectors
from .context import valid_zone
from .db import Embedding, Fact, Feedback, Record, config, now

# Old rule output that no longer has value. Hidden while unreviewed, never deleted.
HIDDEN_KINDS = ("time", "preference")


def visible(owner):
    reviewed = select(Feedback.target).where(Feedback.user_id == owner)
    return or_(
        Fact.fact_type.not_in(HIDDEN_KINDS),
        Fact.confirmation_status != "pending",
        Fact.id.in_(reviewed),
    )


class Query(BaseModel):
    q: str = Field(min_length=1, max_length=400, pattern=r"\S")
    mode: Literal["hybrid", "keyword", "semantic"] = "hybrid"
    start: date | None = None
    end: date | None = None
    # The asker's zone decides what "最近" means; China time if not given.
    timezone: str = "Asia/Shanghai"

    @field_validator("timezone")
    @classmethod
    def zone(cls, v):
        return valid_zone(v)


def terms(q):
    # Keep original names, split conversational filler and expand common aliases.
    parts = re.split(
        r"[^\w]+|我|最早|第一次|从前|以前|什么时候|什么|哪些|开始|对|发生过|有没有|提到过|之前|的|了|产生|很大|最近|感到|有|让我|事情|感兴趣|过|吗|是",
        q.lower(),
    )
    words = [p for p in parts if len(p) > 1]
    if not words:
        words = [q.strip().lower().strip("？?")]
    for group in (
        ("ai", "人工智能"),
        ("开心", "高兴", "快乐", "愉快"),
        ("职业", "就业", "工作", "求职"),
        ("焦虑", "担心", "不安"),
    ):
        if any(w in words for w in group):
            words.extend(group)
    return list(dict.fromkeys(w for w in words if w))[:16]


def related(db, owner, rid, facts):
    topics = [
        f.fact_content
        for f in facts
        if f.fact_type == "topic" and f.confirmation_status != "rejected"
    ]
    if not topics:
        return []
    return db.scalars(
        select(Record)
        .where(
            Record.user_id == owner,
            Record.id != rid,
            Record.id.in_(
                select(Fact.record_id).where(
                    Fact.user_id == owner,
                    Fact.fact_type == "topic",
                    Fact.fact_content.in_(topics),
                    Fact.confirmation_status != "rejected",
                )
            ),
        )
        .order_by(Record.record_date.desc())
        .limit(4)
    ).all()


def confirmed_facts(db, owner, record_ids):
    """Return user-confirmed memory interpretations for the requested records."""
    ids = list(dict.fromkeys(record_ids))
    if not ids:
        return {}
    rows = db.scalars(
        select(Fact)
        .where(
            Fact.user_id == owner,
            Fact.record_id.in_(ids),
            Fact.confirmation_status == "confirmed",
        )
        .order_by(Fact.created_at, Fact.id)
    ).all()
    corrected = set(
        db.scalars(
            select(Feedback.target).where(
                Feedback.user_id == owner,
                Feedback.record_id.in_(ids),
                Feedback.action == "corrected",
            )
        ).all()
    )
    grouped = {rid: [] for rid in ids}
    for fact in rows:
        grouped.setdefault(fact.record_id, []).append(
            {
                "id": fact.id,
                "fact_type": fact.fact_type,
                "fact_content": fact.fact_content,
                "source_quote": fact.source_quote,
                "user_corrected": fact.id in corrected,
            }
        )
    return grouped


def retrieve(db, owner, query):
    q = query.q.strip()
    if "\x00" in q:
        raise HTTPException(422, "输入包含无效字符")
    earliest = any(t in q for t in ("最早", "第一次", "何时开始", "什么时候开始"))
    changes = any(t in q for t in ("变化", "改变", "转变", "前后"))
    words = terms(q)
    scope = [Record.user_id == owner]
    start = query.start
    if not start and "最近" in q:
        start = date.fromordinal(
            now().astimezone(ZoneInfo(query.timezone)).date().toordinal() - 29
        )
    if start:
        scope.append(Record.record_date >= start)
    if query.end:
        scope.append(Record.record_date <= query.end)
    lexical = {}
    semantic = {}
    degraded = False
    if query.mode != "keyword":
        if config.embedding_model == "off":
            degraded = True
        else:
            try:
                vec = vectors.encode([q])[0]
            except Exception:
                degraded = True
        if degraded and query.mode == "semantic":
            raise HTTPException(503, "向量模型不可用，请检查本地模型或使用关键词")
        if not degraded:
            distance = Embedding.embedding.cosine_distance(vec)
            stmt = (
                select(Embedding.record_id, Embedding.offset, distance)
                .join(Record, Embedding.record_id == Record.id)
                .where(
                    *scope,
                    Embedding.user_id == owner,
                    Embedding.model == config.embedding_model,
                )
            )
            # ANN can underfill after filtering by account/date. Fall back to exact
            # scoped cosine ranking when too few candidates survive the filter.
            nearest = db.execute(stmt.order_by(distance).limit(32)).all()
            if len(nearest) < 32:
                nearest = db.execute(stmt.order_by(distance + 0.0).limit(32)).all()
            for rid, offset, d in nearest:
                if 1 - d >= 0.54:
                    semantic.setdefault(rid, (1 - d, offset))
    matched_facts = {}
    if query.mode != "semantic":
        fact_conditions = [
            Fact.fact_content.icontains(w, autoescape=True) for w in words
        ]
        correction_query = any(t in q for t in ("修改", "修正", "更正", "纠正"))
        corrected_targets = select(Feedback.target).where(
            Feedback.user_id == owner,
            Feedback.action == "corrected",
        )
        fact_filters = [
            Fact.user_id == owner,
            Fact.confirmation_status == "confirmed",
        ]
        if fact_conditions or correction_query:
            fact_match = []
            if fact_conditions:
                fact_match.append(or_(*fact_conditions))
            if correction_query:
                fact_match.append(Fact.id.in_(corrected_targets))
            fact_rows = db.scalars(
                select(Fact)
                .join(Record, Fact.record_id == Record.id)
                .where(*scope, *fact_filters, or_(*fact_match))
                .order_by(Fact.created_at, Fact.id)
            ).all()
            fact_map = confirmed_facts(
                db, owner, list(dict.fromkeys(f.record_id for f in fact_rows))
            )
            for rid, facts in fact_map.items():
                matched_facts[rid] = [
                    fact
                    for fact in facts
                    if any(
                        w in fact["fact_content"].lower() for w in words
                    )
                    or (correction_query and fact["user_corrected"])
                ]
        if words:
            predicates = [Record.content.icontains(w, autoescape=True) for w in words]
            fact_search_conditions = list(fact_conditions)
            if correction_query:
                fact_search_conditions.append(Fact.id.in_(corrected_targets))
            corrected = select(Fact.record_id).where(
                *fact_filters,
                or_(*fact_search_conditions),
            )
            stmt = select(Record.id, Record.content).where(
                *scope, or_(*predicates, Record.id.in_(corrected))
            )
            for rid, text in db.execute(stmt):
                positions = [text.lower().find(w) for w in words if w in text.lower()]
                lexical[rid] = (
                    len(positions),
                    max(0, min(positions, default=0) - 80),
                )
        elif correction_query and matched_facts:
            for rid in matched_facts:
                lexical[rid] = (0, 0)
    ids = lexical.keys() | semantic.keys()
    found = []
    if ids:
        for row in db.scalars(select(Record).where(*scope, Record.id.in_(ids))):
            count, pos = lexical.get(row.id, (0, 0))
            sim, offset = semantic.get(row.id, (0, 0))
            score = sim + (0.35 + min(count, 3) * 0.1 if row.id in lexical else 0)
            if count:
                offset = pos
            found.append(
                dict(
                    id=row.id,
                    version=row.version,
                    record_date=row.record_date.isoformat(),
                    created_at=row.created_at.isoformat(),
                    quote=row.content[offset : offset + vectors.WINDOW],
                    score=round(score, 5),
                    similarity=round(sim, 5),
                    keyword=row.id in lexical,
                    matched_facts=matched_facts.get(row.id, []),
                )
            )
    found.sort(
        key=lambda x: (x["score"], x["record_date"], x["created_at"]), reverse=True
    )
    if earliest or changes:
        strong = [
            x
            for x in found
            if x["keyword"]
            or x["similarity"] >= max(0.52, found[0]["similarity"] - 0.07)
        ]
        if strong:
            found = sorted(strong, key=lambda x: (x["record_date"], x["created_at"]))
            if changes and len(found) > 6:
                found = found[:3] + found[-3:]
    return {
        "results": found[:15],
        "degraded": degraded,
        "earliest": earliest,
        "changes": changes,
    }
