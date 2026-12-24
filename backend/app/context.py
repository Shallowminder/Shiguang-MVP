"""Place, weather, emotions, tags and time shared by records and ideas."""

import re
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, HTTPException
from pydantic import AwareDatetime, BaseModel, Field, field_validator, model_validator
from sqlalchemy import delete, exists, func, select, update
from sqlalchemy.dialects.postgresql import insert

from .db import WEATHER, Idea, Record, Tag, Tagging, now, uid
from .deps import DB, Me

router = APIRouter()
COLUMNS = (
    "place_name",
    "place_lat",
    "place_lng",
    "weather",
    "temperature",
    "emotions",
    "occurred_at",
    "timezone",
)
# Offered before the user has used any emotion of their own.
DEFAULT_EMOTIONS = (
    "平静 满足 喜悦 期待 疲惫 迷茫 孤独 焦虑 遗憾 释然 兴奋 感动".split()
)


def clean(value):
    """Collapse whitespace; reject NUL. Empty becomes None."""
    if value is None:
        return None
    if "\x00" in value:
        raise ValueError("invalid character")
    return re.sub(r"\s+", " ", value).strip() or None


def tag_name(value):
    return clean((value or "").lstrip("#＃"))


def valid_zone(value):
    if value is None:
        return None
    try:
        ZoneInfo(value)
    except (ZoneInfoNotFoundError, ValueError):
        raise ValueError("unknown time zone") from None
    return value


class Emotion(BaseModel):
    name: str = Field(min_length=1, max_length=20)
    intensity: int | None = Field(default=None, ge=1, le=5)

    @field_validator("name")
    @classmethod
    def strip(cls, v):
        v = clean(v)
        if not v:
            raise ValueError("empty")
        return v


class ContextIn(BaseModel):
    """All optional. Fields left out of a request keep their stored value."""

    place_name: str | None = Field(default=None, max_length=80)
    place_lat: float | None = Field(default=None, ge=-90, le=90)
    place_lng: float | None = Field(default=None, ge=-180, le=180)
    weather: Literal[WEATHER] | None = None
    temperature: float | None = Field(default=None, ge=-90, le=70)
    emotions: list[Emotion] = Field(default=[], max_length=12)
    tags: list[str] = Field(default=[], max_length=20)
    occurred_at: AwareDatetime | None = None
    timezone: str | None = Field(default=None, max_length=64)

    @field_validator("place_name")
    @classmethod
    def place(cls, v):
        return clean(v)

    @field_validator("timezone")
    @classmethod
    def zone(cls, v):
        return valid_zone(v)

    @field_validator("emotions")
    @classmethod
    def unique_emotions(cls, v):
        seen = {}
        for e in v:
            seen.setdefault(e.name.casefold(), e)
        return list(seen.values())

    @field_validator("tags")
    @classmethod
    def unique_tags(cls, v):
        seen = {}
        for raw in v:
            name = tag_name(raw)
            if name and len(name) > 40:
                raise ValueError("tag too long")
            if name:
                seen.setdefault(name.casefold(), name)
        return list(seen.values())

    @model_validator(mode="after")
    def coordinates(self):
        if (self.place_lat is None) != (self.place_lng is None):
            raise ValueError("latitude and longitude go together")
        return self


def apply(db, row, data, column):
    """Copy the context fields present in the request onto a flushed row."""
    for name in data.model_fields_set & set(COLUMNS):
        value = getattr(data, name)
        if name == "emotions":
            value = [e.model_dump() for e in value]
        setattr(row, name, value)
    if "tags" in data.model_fields_set:
        set_tags(db, row.user_id, column, row.id, data.tags)


def local_date_matches(row):
    """record_date is the user's own calendar day for the moment it happened."""
    if row.occurred_at and row.timezone:
        if row.occurred_at.astimezone(ZoneInfo(row.timezone)).date() != row.record_date:
            raise HTTPException(422, "发生时间与记录日期不一致，请检查时区")


def set_tags(db, owner, column, item_id, names):
    keys = {n.casefold(): n for n in names}
    if keys:
        # Sorted inserts keep concurrent saves from deadlocking on the same tags.
        db.execute(
            insert(Tag)
            .values(
                [
                    dict(id=uid(), user_id=owner, name=keys[k], key=k, created_at=now())
                    for k in sorted(keys)
                ]
            )
            .on_conflict_do_nothing(index_elements=["user_id", "key"])
        )
    ids = dict(
        db.execute(select(Tag.key, Tag.id).where(Tag.user_id == owner, Tag.key.in_(keys))).all()
    )
    target = getattr(Tagging, column)
    db.execute(delete(Tagging).where(Tagging.user_id == owner, target == item_id))
    for k in keys:  # one flush per tag keeps the user's order in created_at
        db.add(Tagging(user_id=owner, tag_id=ids[k], **{column: item_id}))
        db.flush()


def tags_for(db, owner, column, ids):
    target = getattr(Tagging, column)
    found = {i: [] for i in ids}
    if ids:
        for item, name in db.execute(
            select(target, Tag.name)
            .join(Tag, Tag.id == Tagging.tag_id)
            .where(Tagging.user_id == owner, target.in_(ids))
            .order_by(Tagging.created_at, Tag.key)
        ):
            found[item].append(name)
    return found


def show(db, rows, column="record_id"):
    """Serialize records or ideas with their tags, in one query for the tags."""
    rows = list(rows)
    if not rows:
        return []
    tags = tags_for(db, rows[0].user_id, column, [r.id for r in rows])
    return [
        {c.name: getattr(r, c.name) for c in r.__table__.columns} | {"tags": tags[r.id]}
        for r in rows
    ]


def same(row, data, column, db):
    """True when a replayed create carries exactly what was stored."""
    stored = show(db, [row], column)[0]
    for name in COLUMNS:
        value = getattr(data, name)
        if name == "emotions":
            value = [e.model_dump() for e in value]
        if stored[name] != value:
            return False
    return {t.casefold() for t in stored["tags"]} == {t.casefold() for t in data.tags}


class Filters(BaseModel):
    tags: list[str] = Field(default=[], max_length=10)
    emotions: list[str] = Field(default=[], max_length=10)
    weather: Literal[WEATHER] | None = None
    place: str | None = Field(default=None, max_length=80)

    def terms(self, model, owner):
        column = "record_id" if model is Record else "idea_id"
        found = []
        for name in self.tags:
            key = (tag_name(name) or "").casefold()
            found.append(
                exists().where(
                    Tagging.user_id == owner,
                    getattr(Tagging, column) == model.id,
                    Tagging.tag_id == Tag.id,
                    Tag.key == key,
                )
            )
        for name in self.emotions:
            found.append(model.emotions.contains([{"name": clean(name)}]))
        if self.weather:
            found.append(model.weather == self.weather)
        if clean(self.place):
            found.append(func.lower(model.place_name) == func.lower(clean(self.place)))
        return found


def usage(db, owner):
    """Places and emotions with how often and when they were last used."""
    places, emotions = {}, {}
    for model in (Record, Idea):
        for name, lat, lng, feelings, at in db.execute(
            select(
                model.place_name,
                model.place_lat,
                model.place_lng,
                model.emotions,
                model.updated_at,
            ).where(model.user_id == owner)
        ):
            if name:
                p = places.setdefault(
                    name.casefold(), dict(name=name, count=0, last_used=at, lat=None, lng=None)
                )
                p["count"] += 1
                if at >= p["last_used"]:
                    p.update(last_used=at, name=name)
                    # Typing a known place by name must not lose its position.
                    if lat is not None:
                        p.update(lat=lat, lng=lng)
                elif p["lat"] is None:
                    p.update(lat=lat, lng=lng)
            for e in feelings:
                item = emotions.setdefault(
                    e["name"].casefold(), dict(name=e["name"], count=0, last_used=at)
                )
                item["count"] += 1
                item["last_used"] = max(item["last_used"], at)
    return places, emotions


def recent(items):
    return sorted(items, key=lambda x: (x["last_used"], x["count"]), reverse=True)


@router.get("/suggestions")
def suggestions(db: DB, user: Me, q: str = ""):
    q = (tag_name(q[:40]) or "").casefold()
    places, emotions = usage(db, user.id)
    for name in DEFAULT_EMOTIONS:
        emotions.setdefault(name, dict(name=name, count=0, last_used=None))
    used = [e for e in emotions.values() if e["count"]]
    unused = [e for e in emotions.values() if not e["count"]]
    pick = [x for x in tag_rows(db, user.id) if q in x["name"].casefold()]
    return {
        "tags": pick[:20],
        "places": [p for p in recent(places.values()) if q in p["name"].casefold()][:12],
        "emotions": [e for e in recent(used) + unused if q in e["name"].casefold()],
        "weather": list(WEATHER),
    }


def tag_rows(db, owner):
    rows = db.execute(
        select(
            Tag.id,
            Tag.name,
            func.count(Tagging.id).label("count"),
            func.max(Tagging.created_at).label("last_used"),
        )
        .outerjoin(Tagging, Tagging.tag_id == Tag.id)
        .where(Tag.user_id == owner)
        .group_by(Tag.id)
        .order_by(func.max(Tagging.created_at).desc().nulls_last(), Tag.key)
    )
    return [dict(r._mapping) for r in rows]


@router.get("/tags")
def tags(db: DB, user: Me):
    return tag_rows(db, user.id)


class Rename(BaseModel):
    name: str = Field(min_length=1, max_length=41)


def own_tag(db, owner, tid):
    tag = db.scalar(
        select(Tag).where(Tag.user_id == owner, Tag.id == tid).with_for_update()
    )
    if not tag:
        raise HTTPException(404, "找不到这个标签")
    return tag


@router.patch("/tags/{tid}")
def rename(tid: str, data: Rename, db: DB, user: Me):
    tag = own_tag(db, user.id, tid)
    name = tag_name(data.name)
    if not name or len(name) > 40:
        raise HTTPException(422, "标签名不能为空，最多 40 个字")
    other = db.scalar(
        select(Tag).where(
            Tag.user_id == user.id, Tag.key == name.casefold(), Tag.id != tid
        )
    )
    if other:
        # Renaming onto an existing tag merges the two without duplicates.
        for column in ("record_id", "idea_id"):
            col = getattr(Tagging, column)
            taken = select(col).where(Tagging.tag_id == other.id, col.is_not(None))
            db.execute(delete(Tagging).where(Tagging.tag_id == tid, col.in_(taken)))
        db.execute(update(Tagging).where(Tagging.tag_id == tid).values(tag_id=other.id))
        db.delete(tag)
        tag = other
    tag.name, tag.key = name, name.casefold()
    db.commit()
    return next(t for t in tag_rows(db, user.id) if t["id"] == tag.id)


@router.delete("/tags/{tid}")
def remove_tag(tid: str, db: DB, user: Me):
    db.delete(own_tag(db, user.id, tid))
    db.commit()
    return {"ok": True}
