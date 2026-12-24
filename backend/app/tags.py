"""Record-local bindings. Tag edits never rewrite a user's Markdown or evidence."""

import re
import unicodedata
from typing import Literal

from fastapi import HTTPException
from markdown_it import MarkdownIt
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert

from .db import Tag, TagLink, Record

Kind = Literal[
    "time", "location", "person", "emotion", "activity", "weather", "topic", "custom"
]
md = (
    MarkdownIt("commonmark", {"html": False})
    .enable("strikethrough")
    .disable("text_join")
)
pattern = re.compile(r"(?<![\w#\\/])#([\w][\w-]{0,63})(?![\w-])")


def norm(name):
    return unicodedata.normalize("NFKC", name.strip()).casefold()


def hashtags(content):
    # The Markdown parser removes code, link destinations and heading delimiters.
    found = {}
    for block in md.parse(content):
        for item in block.children or []:
            if item.type == "text":
                for match in pattern.finditer(item.content):
                    name = match[1]
                    found[norm(name)] = name
    if len(found) > 100:
        raise HTTPException(422, "一条记录最多使用 100 个正文标签")
    return found


class Label(BaseModel):
    kind: Kind
    name: str = Field(min_length=1, max_length=300)

    @field_validator("name")
    @classmethod
    def clean(cls, value):
        if not value.strip() or "\x00" in value or len(norm(value).encode()) > 1200:
            raise ValueError("标签名称无效")
        return value.strip()


class Mark(Label):
    source: Literal["module", "manual"] = "module"
    note: str = Field(default="", max_length=120, pattern=r"^[^\x00]*$")
    id: str | None = None


def get(db, owner, tid):
    tag = db.scalar(select(Tag).where(Tag.user_id == owner, Tag.id == tid))
    if not tag:
        raise HTTPException(404, "标签已不存在，请刷新")
    return tag


def ensure(db, owner, kind, name):
    key = norm(name)
    stmt = insert(Tag).values(
        user_id=owner, kind=kind, name=name.strip(), normalized=key
    )
    db.execute(
        stmt.on_conflict_do_nothing(index_elements=["user_id", "normalized", "kind"])
    )
    return db.scalar(
        select(Tag).where(Tag.user_id == owner, Tag.normalized == key, Tag.kind == kind)
    )


def link(db, row, tag, source, ref="", note=None):
    db.execute(
        insert(TagLink)
        .values(
            user_id=row.user_id,
            record_id=row.id,
            tag_id=tag.id,
            source=source,
            ref=ref,
            note=note,
        )
        .on_conflict_do_nothing()
    )


def assign(db, row, marks, choices):
    owner = row.user_id
    scope = (TagLink.user_id == owner, TagLink.record_id == row.id)
    if marks is not None:
        old = {
            (x.tag_id, x.source): (x.note, x.created_at)
            for x in db.scalars(
                select(TagLink).where(*scope, TagLink.source.in_(["manual", "module"]))
            )
        }
        keep = set()
        for mark in marks:
            tag = (
                get(db, owner, mark.id)
                if mark.id
                else ensure(db, owner, mark.kind, mark.name)
            )
            if tag.kind != mark.kind or tag.normalized != norm(mark.name):
                raise HTTPException(409, "标签已更改，请重新打开记录")
            key = (tag.id, mark.source)
            keep.add(key)
            if key not in old:
                link(db, row, tag, mark.source, note=mark.note)
            elif old[key][0] != mark.note:
                db.execute(
                    update(TagLink)
                    .where(
                        *scope, TagLink.tag_id == tag.id, TagLink.source == mark.source
                    )
                    .values(note=mark.note)
                )
        for tid, source in old.keys() - keep:
            db.execute(
                delete(TagLink).where(
                    *scope, TagLink.tag_id == tid, TagLink.source == source
                )
            )
    words = hashtags(row.content)
    previous = row.body_bindings or {}
    bound = {}
    selected = {}
    for tag in db.scalars(
        select(Tag)
        .join(TagLink, TagLink.tag_id == Tag.id)
        .where(*scope, TagLink.source.in_(["manual", "module"]))
    ):
        selected.setdefault(tag.normalized, {})[tag.id] = tag
    candidates = {}
    if words:
        for tag in db.scalars(
            select(Tag).where(Tag.user_id == owner, Tag.normalized.in_(words))
        ):
            candidates.setdefault(tag.normalized, {})[tag.id] = tag
    db.execute(delete(TagLink).where(*scope, TagLink.source == "markdown"))
    for key, name in words.items():
        choice = choices.get(name)
        match = selected.get(key) or candidates.get(key, {})
        if choice:
            tag = ensure(db, owner, choice, name)
        elif key in previous:
            tag = db.scalar(
                select(Tag).where(Tag.user_id == owner, Tag.id == previous[key])
            )
            if not tag:
                bound[key] = None
                continue
            # A newly chosen dimension takes precedence over an automatic custom tag.
            if tag.kind == "custom" and len(selected.get(key, {})) == 1:
                tag = next(iter(selected[key].values()))
        elif len(match) > 1:
            raise HTTPException(409, "请为同名标签 #" + name + " 选择类别")
        else:
            tag = (
                next(iter(match.values()))
                if match
                else ensure(db, owner, "custom", name)
            )
        bound[key] = tag.id
        link(db, row, tag, "markdown", key)
    row.body_bindings = bound


def sync_fact(db, row, f):
    db.execute(
        delete(TagLink).where(
            TagLink.user_id == row.user_id,
            TagLink.record_id == row.id,
            TagLink.source == "ai",
            TagLink.ref == f.id,
        )
    )
    if f.confirmation_status == "confirmed":
        kind = {"goal": "topic", "event": "activity", "preference": "custom"}.get(
            f.fact_type, f.fact_type
        )
        link(db, row, ensure(db, row.user_id, kind, f.fact_content), "ai", f.id)


def list_tags(db, owner):
    query = (
        select(
            Tag.id,
            Tag.name,
            Tag.kind,
            func.count(func.distinct(TagLink.record_id)).label("uses"),
            func.max(TagLink.created_at).label("recent"),
        )
        .outerjoin(TagLink, TagLink.tag_id == Tag.id)
        .where(Tag.user_id == owner)
        .group_by(Tag.id)
        .order_by(func.max(TagLink.created_at).desc().nullslast(), Tag.name)
    )
    return db.execute(query).mappings().all()


def details(db, row):
    return (
        db.execute(
            select(
                Tag.id, Tag.kind, Tag.name, TagLink.source, TagLink.note, TagLink.ref
            )
            .join(TagLink, TagLink.tag_id == Tag.id)
            .where(TagLink.user_id == row.user_id, TagLink.record_id == row.id)
            .order_by(TagLink.created_at, Tag.name)
        )
        .mappings()
        .all()
    )


def merge(db, owner, tid, target):
    if tid == target:
        raise HTTPException(422, "请选择另一个标签")
    src = get(db, owner, tid)
    dest = get(db, owner, target)
    for old in db.scalars(
        select(TagLink).where(TagLink.tag_id == tid, TagLink.user_id == owner)
    ):
        row = db.scalar(
            select(Record)
            .where(Record.id == old.record_id, Record.user_id == owner)
            .with_for_update()
        )
        if not row:
            continue
        if old.source == "markdown":
            row.body_bindings = {**(row.body_bindings or {}), old.ref: target}
        stmt = insert(TagLink).values(
            user_id=owner,
            record_id=row.id,
            tag_id=dest.id,
            source=old.source,
            ref=old.ref,
            note=old.note,
            created_at=old.created_at,
        )
        db.execute(
            stmt.on_conflict_do_update(
                index_elements=["record_id", "tag_id", "source", "ref"],
                set_={
                    "created_at": func.greatest(TagLink.created_at, old.created_at),
                    "note": func.concat_ws(
                        " / ", func.nullif(TagLink.note, ""), func.nullif(old.note, "")
                    ),
                },
            )
        )
    db.delete(src)
    db.commit()
    return {"ok": True}
