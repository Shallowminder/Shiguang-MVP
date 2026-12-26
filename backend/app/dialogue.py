from pydantic import BaseModel, Field
from sqlalchemy import select

from . import ai, consent, prompts
from .db import Fact, Media, Record, config, uid
from .search import confirmed_facts, retrieve, terms


class Citation(BaseModel):
    index: int = Field(ge=0, strict=True)
    quote: str = Field(min_length=2, max_length=400, pattern=r"\S")
    fact_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")


class Answer(BaseModel):
    citations: list[Citation] = Field(max_length=6)
    interpretation: str = Field(default="", max_length=600)


def snapshot_current(db, owner, items, snapshot_facts):
    """Re-read the DB before generation: confirmed history must be unchanged."""
    for x in items:
        row = db.scalar(
            select(Record).where(Record.user_id == owner, Record.id == x["id"])
        )
        if (
            not row
            or row.version != x["version"]
            or row.record_date.isoformat() != x["record_date"]
            or x["quote"] not in row.content
        ):
            return False
        current = {
            f["id"]: f["fact_content"]
            for f in confirmed_facts(db, owner, [x["id"]]).get(x["id"], [])
        }
        for f in snapshot_facts.get(x["id"], []):
            if current.get(f["id"]) != f["fact_content"]:
                return False
    return True


def respond(db, owner, query, grant=None, confirmed=None):
    # A live grant without the exact confirmed snapshot must never re-retrieve
    # history and then call the external service under that authorization.
    if confirmed is None and consent.allows(grant, "answer"):
        grant = None
    # When a valid grant exists, send exactly the snapshot the user confirmed;
    # never run a second retrieval that could produce different sources.
    snapshot = confirmed if consent.allows(grant, "answer") else None
    if snapshot:
        hits, items, all_facts = snapshot["flags"], snapshot["items"], snapshot["facts"]
    else:
        hits = retrieve(db, owner, query)
        items = hits["results"][:6]
        all_facts = confirmed_facts(db, owner, [x["id"] for x in items])
    # "local" means no grant was consumed: the local answerer produced this
    # result, so the same literal-match/citation rules as mock mode apply.
    local = not consent.allows(grant, "answer")
    result = dict(
        id=uid(),
        message="现有记录不足，无法确定。",
        interpretation="",
        sources=[],
        degraded=hits["degraded"],
        provider=ai.effective_provider(grant, "answer"),
    )
    if snapshot and not snapshot_current(db, owner, items, all_facts):
        return dict(
            result,
            message="历史片段已变化，请重新确认后再发送。",
            sources=[],
            provider="local",
        )
    if not items:
        return result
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
        if local:
            words = terms(query.q)
            source["matched"] = any(w in x["quote"].lower() for w in words)
            for fact in source["facts"]:
                fact["matched"] = any(w in fact["fact_content"].lower() for w in words)
        sources.append(source)
    db.rollback()  # release the connection during generation
    try:
        answer = ai.provider(grant, "answer").generate(
            prompts.ANSWER, {"question": query.q, "sources": sources}, Answer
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
        cited_fact = (
            next(
                (
                    f
                    for f in source_facts
                    if f["id"] == c.fact_id and f["fact_content"] == c.quote
                ),
                None,
            )
            if c.fact_id
            else None
        )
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
            evidence = row.content
            if current_fact and current_fact.media_id:
                evidence = (
                    db.scalar(
                        select(Media.transcript).where(
                            Media.id == current_fact.media_id,
                            Media.record_id == row.id,
                            Media.user_id == owner,
                        )
                    )
                    or ""
                )
            if (
                not current_fact
                or current_fact.fact_content != c.quote
                or current_fact.source_quote not in evidence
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
                **(
                    {"source_kind": current_fact.source_kind}
                    if current_fact.media_id
                    else {}
                ),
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
    elif local:
        message = "本地演示模式仅展示匹配到的原文或已确认记忆，不生成进一步解读。"
    else:
        message = "以下是与你的问题相关的记录。"
    return dict(
        result,
        message=message,
        sources=refs,
        interpretation=answer.interpretation if len(refs) == len(selected) else "",
    )
