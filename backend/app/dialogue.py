from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select

from . import ai, assist, prompts
from .db import Fact, Record, config, uid
from .search import confirmed_facts, retrieve, terms


class Citation(BaseModel):
    index: int = Field(ge=0, strict=True)
    quote: str = Field(min_length=2, max_length=400, pattern=r"\S")
    fact_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")


class Answer(BaseModel):
    citations: list[Citation] = Field(max_length=6)
    interpretation: str = Field(default="", max_length=600)


def prepare(db, owner, query):
    """Local retrieval only: what memory dialogue would send for this question."""
    hits = retrieve(db, owner, query)
    items = hits["results"][:6]
    result = dict(
        id=uid(),
        message="现有记录不足，无法确定。",
        interpretation="",
        sources=[],
        degraded=hits["degraded"],
        provider=config.ai_provider,
    )
    if not items:
        return hits, items, result, {}, []
    all_facts = confirmed_facts(db, owner, [x["id"] for x in items])
    query_terms = terms(query.q)
    facts_by_record = {
        rid: [
            fact
            for fact in facts
            if fact["user_corrected"]
            or any(
                word in fact["fact_content"].lower()
                or word in fact["source_quote"].lower()
                for word in query_terms
            )
        ][:16]
        for rid, facts in all_facts.items()
    }
    sources = []
    for i, x in enumerate(items):
        facts = facts_by_record.get(x["id"], [])
        source = dict(
            index=i,
            record_date=x["record_date"],
            quote=x["quote"],
            facts=facts,
        )
        if config.ai_provider == "mock":
            words = terms(query.q)
            source["matched"] = any(w in x["quote"].lower() for w in words)
            for fact in source["facts"]:
                fact["matched"] = any(
                    w in fact["fact_content"].lower() for w in words
                )
        sources.append(source)
    return hits, items, result, facts_by_record, sources


def chat_data(query, sources):
    return {"question": query.q, "sources": sources}


def respond(db, owner, query):
    hits, items, result, facts_by_record, sources = prepare(db, owner, query)
    if not items:
        return result
    query_terms = terms(query.q)
    data = chat_data(query, sources)
    try:
        if config.ai_provider == "mock":
            db.rollback()  # release the connection during generation
            answer = ai.provider().generate(prompts.ANSWER, data, Answer)
        else:
            versions = {x["id"]: x["version"] for x in items}
            answer, reused = assist.generate(
                db, owner, "chat", prompts.ANSWER, data, Answer, versions, {}
            )
            result["reused"] = reused
    except HTTPException as e:
        if e.status_code == 409:
            raise
        return dict(
            result, message="回答生成失败，请稍后重试。原始记录不受影响。", failed=True
        )
    except Exception:
        return dict(
            result, message="回答生成失败，请稍后重试。原始记录不受影响。", failed=True
        )
    selected = {}
    for c in answer.citations:
        if c.index >= len(items):
            return result
        x = items[c.index]
        source_facts = facts_by_record.get(x["id"], [])
        cited_fact = next(
            (
                f
                for f in source_facts
                if f["id"] == c.fact_id and f["fact_content"] == c.quote
            ),
            None,
        ) if c.fact_id else None
        # Be tolerant of providers omitting fact_id when the exact corrected
        # content uniquely identifies one confirmed fact in this source.
        if not cited_fact and not c.fact_id:
            matches = [f for f in source_facts if f["fact_content"] == c.quote]
            if len(matches) == 1:
                cited_fact = matches[0]
        if c.fact_id and not cited_fact:
            return result
        if not cited_fact and c.quote not in x["quote"]:
            return result

        # Re-check the current record and, for memory citations, the current
        # confirmed fact after generation so stale model output cannot be shown.
        row = db.scalar(
            select(Record).where(Record.user_id == owner, Record.id == x["id"])
        )
        if (
            not row
            or row.record_date.isoformat() != x["record_date"]
            or row.version != x["version"]
        ):
            return result
        if cited_fact:
            current_fact = db.scalar(
                select(Fact).where(
                    Fact.id == cited_fact["id"],
                    Fact.user_id == owner,
                    Fact.record_id == row.id,
                    Fact.confirmation_status == "confirmed",
                )
            )
            if (
                not current_fact
                or current_fact.fact_content != c.quote
                or current_fact.source_quote not in row.content
            ):
                return result
            selected[(c.index, cited_fact["id"])] = {
                "id": row.id,
                "quote": c.quote,
                "record_date": x["record_date"],
                "created_at": x["created_at"],
                "source_type": "fact",
                "fact_id": current_fact.id,
                "fact_type": current_fact.fact_type,
                "user_corrected": cited_fact["user_corrected"],
                "source_quote": current_fact.source_quote,
            }
        else:
            if c.quote not in row.content:
                return result
            selected[(c.index, "record")] = {
                "id": row.id,
                "quote": c.quote,
                "record_date": x["record_date"],
                "created_at": x["created_at"],
                "source_type": "record",
            }
    if not selected:
        return result
    refs = [selected[key] for key in sorted(selected, key=lambda k: (k[0], k[1]))]
    if hits["changes"] and len({r["record_date"] for r in refs}) < 2:
        return dict(
            result, message="缺少不同日期的依据，无法确定长期变化。", sources=refs
        )
    if hits["earliest"]:
        message = f"本次检索中，最早的相关记录日期为 {refs[0]['record_date']}。仅凭记录无法确定实际开始的日期。"
        # An unrelated correction in the same record can sort before "record"
        # by UUID. Rank evidence within the earliest record by its actual text.
        first = [r for r in refs if r["id"] == refs[0]["id"]]

        def relevance(ref):
            words = (ref["quote"] + " " + ref.get("source_quote", "")).lower()
            return (
                any(word in words for word in query_terms),
                ref["source_type"] == "record",
            )

        refs = [max(first, key=relevance)]
    elif config.ai_provider == "mock":
        message = "本地演示模式仅展示匹配到的原文或已确认记忆，不生成进一步解读。"
    else:
        message = "以下是与你的问题相关的记录。"
    return dict(
        result,
        message=message,
        sources=refs,
        interpretation=answer.interpretation if len(refs) == len(selected) else "",
    )
