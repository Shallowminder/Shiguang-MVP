"""Private attachments, committed with the record. No public bucket or URL."""

import base64
from io import BytesIO
from typing import Literal
from urllib.parse import urlsplit

import av
from PIL import Image, ImageOps
from fastapi import HTTPException
from openai import OpenAI
from pydantic import BaseModel, Field
from sqlalchemy import delete, select, func
from sqlalchemy.orm import defer

from . import ai, consent, prompts
from .db import Media, Fact, Feedback, Record, Session, TagLink, config

LIMIT = 6 * 1024 * 1024


class Upload(BaseModel):
    id: str = Field(pattern="^[a-f0-9]{32}$")
    kind: Literal["image", "audio"]
    data: str | None = Field(None, max_length=LIMIT * 4 // 3)
    transcript: str = Field("", max_length=12000, pattern=r"^[^\x00]*$")
    analyze: bool = False


def validate(kind, data):
    try:
        if kind == "image":
            with Image.open(BytesIO(data), formats=["JPEG", "PNG", "WEBP"]) as im:
                if im.width * im.height > 16000000 or getattr(im, "is_animated", False):
                    raise ValueError()
                mime = Image.MIME[im.format]
                im.load()
                return mime
        # Restrict demuxers. Uploaded bytes must not open a playlist or URL.
        if data.startswith(b"RIFF") and data[8:12] == b"WAVE":
            fmt, mime = "wav", "audio/wav"
        elif data.startswith(b"\x1aE\xdf\xa3"):
            fmt, mime = "matroska", "audio/webm"
        elif data.startswith(b"OggS"):
            fmt, mime = "ogg", "audio/ogg"
        elif data[4:8] == b"ftyp":
            fmt, mime = "mov", "audio/mp4"
        elif data.startswith(b"ID3") or data[:2] in (
            b"\xff\xfb",
            b"\xff\xf3",
            b"\xff\xf2",
        ):
            fmt, mime = "mp3", "audio/mpeg"
        else:
            raise ValueError()
        with av.open(
            BytesIO(data), format=fmt, options={"protocol_whitelist": "pipe"}
        ) as stream:
            if (
                stream.streams.video
                or not stream.streams.audio
                or next(stream.decode(audio=0), None) is None
            ):
                raise ValueError()
        return mime
    except Exception:
        raise HTTPException(
            422, "附件无法读取。请使用静态图片或支持的音频格式。"
        ) from None


def scope(row):
    return (Media.user_id == row.user_id, Media.record_id == row.id)


def invalidate(db, row, mid):
    cond = (Fact.record_id == row.id, Fact.user_id == row.user_id, Fact.media_id == mid)
    ids = select(Fact.id).where(*cond)
    db.execute(
        delete(TagLink).where(
            TagLink.record_id == row.id,
            TagLink.user_id == row.user_id,
            TagLink.source == "ai",
            TagLink.ref.in_(ids),
        )
    )
    db.execute(
        delete(Feedback).where(
            Feedback.user_id == row.user_id,
            Feedback.record_id == row.id,
            Feedback.target.in_(ids),
        )
    )
    db.execute(delete(Fact).where(*cond))


def attach(db, row, uploads):
    if uploads is None:
        return
    if sum(len(x.data or "") for x in uploads) > LIMIT * 4 // 3 + 32:
        raise HTTPException(413, "每条记录的附件合计最多 6 MB")
    existing = {
        m.id: m
        for m in db.scalars(
            select(Media).where(*scope(row)).options(defer(Media.payload))
        )
    }
    seen = set()
    total = 0
    for item in uploads:
        if item.id in seen:
            raise HTTPException(422, "附件重复")
        seen.add(item.id)
        m = existing.get(item.id)
        if not m:
            if db.scalar(select(Media.id).where(Media.id == item.id)):
                raise HTTPException(409, "附件标识冲突，请重新添加附件")
            if not item.data:
                raise HTTPException(422, "本机附件丢失，请重新添加")
            try:
                blob = base64.b64decode(item.data, validate=True)
            except ValueError:
                raise HTTPException(422, "附件编码无效")
            total += len(blob)
            if total > LIMIT:
                raise HTTPException(413, "每条记录的附件合计最多 6 MB")
            m = Media(
                id=item.id,
                record_id=row.id,
                user_id=row.user_id,
                kind=item.kind,
                payload=blob,
                mime=validate(item.kind, blob),
                transcript="",
                status="stored",
            )
            db.add(m)
        else:
            if item.data or item.kind != m.kind:
                raise HTTPException(409, "附件已更改，请重新打开")
            total += db.scalar(
                select(func.length(Media.payload)).where(
                    Media.id == item.id, *scope(row)
                )
            )
            if total > LIMIT:
                raise HTTPException(413, "每条记录的附件合计最多 6 MB")
        if item.kind == "audio" and item.transcript != m.transcript:
            if item.id in existing:
                invalidate(db, row, item.id)
            m.transcript = item.transcript
            m.status = "stored"
        if item.analyze and not (m.kind == "image" and m.status == "ready"):
            m.status = "pending"
    for mid in existing.keys() - seen:
        invalidate(db, row, mid)
        db.delete(existing[mid])


def details(db, row):
    return (
        db.execute(
            select(
                Media.id,
                Media.kind,
                Media.mime,
                Media.transcript,
                Media.status,
                func.length(Media.payload).label("size"),
            )
            .where(*scope(row))
            .order_by(Media.created_at, Media.id)
        )
        .mappings()
        .all()
    )


def capabilities():
    url = urlsplit(config.media_base_url)
    enabled = bool(
        url.hostname
        and (
            url.scheme == "https"
            or (
                url.scheme == "http"
                and url.hostname in ("localhost", "127.0.0.1", "::1")
            )
        )
    )
    return dict(
        image=enabled and bool(config.vision_model),
        audio=enabled and bool(config.transcription_model),
        host=url.hostname if enabled else None,
        provider=config.ai_provider,
    )


class Observation(ai.Extraction):
    description: str = Field(min_length=1, max_length=12000, pattern=r"^[^\x00]*$")


def recognize(m, day, grant=None):
    if m.kind == "audio" and m.transcript.strip():
        return m.transcript, ai.extract(m.transcript, day, grant), ai.effective_provider(grant, "analyze")
    # Backend gate: image/audio recognition must never reach OpenAI without a
    # consumed, one-shot grant. Cancelling leaves the attachment stored locally.
    if not consent.allows(grant, "vision" if m.kind == "image" else "transcription"):
        raise NotImplementedError
    if not capabilities()[m.kind]:
        raise NotImplementedError
    with OpenAI(
        api_key=config.media_api_key.get_secret_value() or "local",
        base_url=config.media_base_url,
        timeout=60,
        max_retries=1,
    ) as client:
        if m.kind == "audio":
            ext = {"audio/mpeg": "mp3", "audio/mp4": "m4a"}.get(
                m.mime, m.mime.split("/")[1]
            )
            text = client.audio.transcriptions.create(
                model=config.transcription_model,
                file=("record." + ext, m.payload, m.mime),
            ).text.strip()
            if not text or len(text) > 12000 or "\x00" in text:
                raise ValueError()
            return text, None, ai.effective_provider(grant, "transcription")
        with Image.open(BytesIO(m.payload)) as im:
            rgb = ImageOps.exif_transpose(im).convert("RGB")
            rgb.thumbnail((1600, 1600))
            rgb.info.clear()
            out = BytesIO()
            rgb.save(out, "JPEG", quality=90)
        encoded = base64.b64encode(out.getvalue()).decode("ascii")
        result = client.chat.completions.create(
            model=config.vision_model,
            messages=[
                {"role": "system", "content": prompts.VISION},
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "image_url",
                            "image_url": {"url": "data:image/jpeg;base64," + encoded},
                        }
                    ],
                },
            ],
            response_format={"type": "json_object"},
        )
        obs = Observation.model_validate_json(result.choices[0].message.content)
        facts = [
            f
            for f in obs.facts
            if f.source_quote in obs.description
            and f.fact_type != "person"
            and "\x00" not in f.fact_content
        ]
        return obs.description, facts, "vision"


def process(owner, rid, version, grant=None):
    target = select(Record).where(
        Record.id == rid, Record.user_id == owner, Record.version == version
    )
    with Session() as db:
        row = db.scalar(target)
        if not row:
            return
        ids = list(
            db.scalars(select(Media.id).where(*scope(row), Media.status == "pending"))
        )
        day = row.record_date.isoformat()
    for mid in ids:
        with Session() as db:
            if not db.scalar(target):
                return
            m = db.scalar(
                select(Media).where(
                    Media.user_id == owner,
                    Media.record_id == rid,
                    Media.id == mid,
                    Media.status == "pending",
                )
            )
            if not m:
                return
            db.expunge(m)
        text = m.transcript
        try:
            text, facts, provider = recognize(m, day, grant)
            if facts is None:
                facts = ai.extract(text, day, grant)
            status = "ready"
        except NotImplementedError:
            status = "unsupported"
        except Exception:
            status = "failed"
        with Session.begin() as db:
            row = db.scalar(target.with_for_update())
            if not row:
                return
            current = db.scalar(
                select(Media)
                .options(defer(Media.payload))
                .where(*scope(row), Media.id == mid)
            )
            if not current or current.status != "pending":
                continue
            current.status = status
            if m.kind == "audio":
                current.transcript = text
            if status != "ready":
                continue
            current.transcript = text
            previous = {
                (f.fact_type, f.source_quote)
                for f in db.scalars(
                    select(Fact).where(
                        Fact.user_id == owner,
                        Fact.record_id == rid,
                        Fact.media_id == mid,
                    )
                )
            }
            for f in facts:
                key = (f.fact_type, f.source_quote)
                if key not in previous:
                    db.add(
                        Fact(
                            user_id=owner,
                            record_id=rid,
                            provider=provider,
                            source_kind=m.kind,
                            media_id=mid,
                            **f.model_dump(),
                        )
                    )
                    previous.add(key)
