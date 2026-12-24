"""The single path to the paid model: dedupe in-flight calls, reuse results.

A result is keyed by task, model, prompt text, the data sent and the versions
of every source record and idea. It is stored only after a successful call and
removed whenever one of its sources is edited or deleted (see forget()).
"""

import hashlib
import json
from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import delete, or_, select, update
from sqlalchemy.exc import IntegrityError

from . import ai
from .db import AIResult, Idea, Record, config, now, uid

# Longer than the provider's worst case (20 s timeout x 3 tries x 2 attempts).
LEASE = timedelta(seconds=180)


def key_for(task, prompt, data, records, ideas):
    blob = json.dumps(
        [
            task,
            config.deepseek_model,
            hashlib.sha256(prompt.encode()).hexdigest(),
            data,
            sorted(records.items()),
            sorted(ideas.items()),
        ],
        ensure_ascii=False,
        sort_keys=True,
        default=str,
    )
    return hashlib.sha256(blob.encode()).hexdigest()


def cached(db, owner, key):
    return db.scalar(
        select(AIResult.output).where(
            AIResult.user_id == owner, AIResult.key == key, AIResult.status == "done"
        )
    )


def forget(db, owner, record=None, idea=None):
    """Drop results (and in-flight claims) built from a changed source."""
    terms = []
    if record:
        terms.append(AIResult.record_ids.any(record))
    if idea:
        terms.append(AIResult.idea_ids.any(idea))
    db.execute(delete(AIResult).where(AIResult.user_id == owner, or_(*terms)))


def current(db, owner, model, ids):
    if not ids:
        return {}
    return dict(
        db.execute(
            select(model.id, model.version)
            .where(model.user_id == owner, model.id.in_(ids))
            .with_for_update()
        ).all()
    )


def generate(db, owner, task, prompt, data, schema, records, ideas):
    """Return (output, reused). records/ideas map source ids to their versions."""
    key = key_for(task, prompt, data, records, ideas)
    lease = uid()
    row = db.scalar(
        select(AIResult)
        .where(AIResult.user_id == owner, AIResult.key == key)
        .with_for_update()
    )
    if row and row.status == "done":
        return schema.model_validate(row.output), True
    if row and row.updated_at > now() - LEASE:
        db.rollback()
        raise HTTPException(409, "同样的请求正在生成，请稍候")
    if row:  # a claim abandoned by a crashed worker
        row.lease, row.updated_at = lease, now()
    else:
        db.add(
            AIResult(
                user_id=owner,
                key=key,
                task=task,
                status="running",
                lease=lease,
                record_ids=list(records),
                idea_ids=list(ideas),
            )
        )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "同样的请求正在生成，请稍候") from None
    claim = (AIResult.user_id == owner, AIResult.key == key, AIResult.lease == lease)
    try:
        output = ai.provider().generate(prompt, data, schema)
    except Exception:
        db.execute(delete(AIResult).where(*claim))
        db.commit()
        raise HTTPException(502, "云端 AI 暂时不可用，本次没有结果，请稍后重试")
    # Lock the sources so an edit cannot slip in between this check and storing.
    unchanged = (
        current(db, owner, Record, list(records)) == records
        and current(db, owner, Idea, list(ideas)) == ideas
    )
    stored = unchanged and db.execute(
        update(AIResult)
        .where(*claim, AIResult.status == "running")
        .values(status="done", output=output.model_dump(), updated_at=now())
    ).rowcount
    if not stored:
        db.execute(delete(AIResult).where(*claim))
        db.commit()
        raise HTTPException(409, "资料在生成期间有变化，请重新预览后再试")
    db.commit()
    return output, False
