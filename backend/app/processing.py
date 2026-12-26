from sqlalchemy import delete, select

from . import ai, vectors
from .db import Embedding, Fact, Feedback, Record, Session, config


def process(owner, rid, version, grant=None):
    # Never hold the record lock during network or model work.
    target = select(Record).where(
        Record.user_id == owner, Record.id == rid, Record.version == version
    )
    with Session() as db:
        row = db.scalar(target)
        if not row:
            return
        text, day = row.content, row.record_date.isoformat()
    try:
        facts = ai.extract(text, day, grant) if text.strip() else []
    except Exception:
        facts = None
    with Session.begin() as db:
        row = db.scalar(target.with_for_update())
        if not row:
            return
        row.processing_status = "pending"
        if facts is not None:
            scope = (
                Fact.media_id.is_(None),
                Fact.user_id == owner,
                Fact.record_id == rid,
            )
            # A user can return a reviewed memory to pending. Keep that
            # decision and any edits when refreshing the original extraction.
            restored = select(Feedback.target).where(
                Feedback.user_id == owner,
                Feedback.record_id == rid,
                Feedback.action == "pending",
            )
            db.execute(
                delete(Fact).where(
                    *scope,
                    Fact.confirmation_status == "pending",
                    Fact.id.not_in(restored),
                )
            )
            reviewed = {
                (f.fact_type, f.source_quote)
                for f in db.scalars(select(Fact).where(*scope))
            }
            # A reviewer may also have reclassified the same quoted evidence.
            reviewed_quotes = {quote for _, quote in reviewed}
            for f in facts:
                key = (f.fact_type, f.source_quote)
                if key not in reviewed and f.source_quote not in reviewed_quotes:
                    db.add(
                        Fact(
                            provider=ai.effective_provider(grant, "analyze"),
                            user_id=owner,
                            record_id=rid,
                            **f.model_dump(),
                        )
                    )
                    reviewed.add(key)
    try:
        parts = vectors.chunks(text)
    except Exception:
        parts = []
    with Session.begin() as db:
        row = db.scalar(target.with_for_update())
        if not row:
            return
        row.processing_status = "failed" if facts is None else "ready"
        if parts:
            db.execute(
                delete(Embedding).where(
                    Embedding.user_id == owner, Embedding.record_id == rid
                )
            )
            db.add_all(
                [
                    Embedding(
                        user_id=owner,
                        record_id=rid,
                        model=config.embedding_model,
                        offset=i,
                        embedding=v,
                    )
                    for i, v in parts
                ]
            )
            row.indexed_model = config.embedding_model
        elif config.embedding_model != "off":
            row.processing_status = "partial" if facts is not None else "failed"
