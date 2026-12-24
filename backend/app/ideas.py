"""Ideas, user-named links between records and ideas, and the browser import."""

import re
from datetime import datetime, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import AfterValidator, BaseModel, Field, ValidationError
from sqlalchemy import and_, delete, exists, or_, select
from sqlalchemy.exc import IntegrityError

from . import assist, context, vectors
from .context import ContextIn, Filters, show
from .db import (
    Deleted,
    Idea,
    IdeaEmbedding,
    IdeaNote,
    IdeaSource,
    Link,
    Record,
    Session,
    config,
    now,
    uid,
)
from .deps import DB, Me, digest

router = APIRouter()
HEX = r"^[0-9a-f]{32}$"
NODE = r"^[ri]:[0-9a-f]{32}$"


def nonempty(v):
    if v is not None and (not v.strip() or "\x00" in v):
        raise ValueError("empty")
    return v


Text = Annotated[str, AfterValidator(nonempty)]
Label = Annotated[str | None, AfterValidator(lambda v: context.clean(v))]


def derived(owner, kind, client_id):
    """Stable per-account id, so replays and re-imports land on one row."""
    return digest(f"{owner}:{kind}:{client_id}")[:32]


def gone(db, owner, item_id):
    return db.scalar(
        select(exists().where(Deleted.user_id == owner, Deleted.id == item_id))
    )


# ---------- ideas ----------


class SourceIn(BaseModel):
    record_id: str = Field(pattern=HEX)
    quote: str = Field(min_length=1, max_length=2000)


class IdeaIn(ContextIn):
    content: Text = Field(min_length=1, max_length=4000)
    source: Literal["manual", "excerpt", "explore", "distill"] = "manual"
    sources: list[SourceIn] = Field(default=[], max_length=12)
    starred: bool = False
    client_id: str | None = Field(default=None, pattern=HEX)


class IdeaEdit(ContextIn):
    version: str
    content: Text | None = Field(default=None, min_length=1, max_length=4000)
    starred: bool | None = None
    archived: bool | None = None


class NoteIn(BaseModel):
    content: Text = Field(min_length=1, max_length=4000)


class IdeaQuery(Filters):
    q: str = Field(default="", max_length=400)
    starred: bool | None = None
    archived: bool | None = False
    offset: int = Field(default=0, ge=0, le=2147483647)


def own_idea(db, owner, iid, lock=False):
    stmt = select(Idea).where(Idea.user_id == owner, Idea.id == iid)
    row = db.scalar(stmt.with_for_update() if lock else stmt)
    if not row:
        raise HTTPException(404, "找不到这个点子")
    return row


def add_sources(db, owner, iid, sources):
    """Only verbatim excerpts of the user's own, existing records are kept."""
    for s in sources:
        record = db.scalar(
            select(Record).where(Record.user_id == owner, Record.id == s.record_id)
        )
        if not record:
            raise HTTPException(404, "找不到来源记录")
        if s.quote not in record.content:
            raise HTTPException(422, "摘录必须是原文中连续的一段文字")
        db.add(
            IdeaSource(
                user_id=owner,
                idea_id=iid,
                record_id=record.id,
                record_date=record.record_date,
                quote=s.quote,
            )
        )


def detail(db, row):
    owner = row.user_id
    notes = db.scalars(
        select(IdeaNote)
        .where(IdeaNote.user_id == owner, IdeaNote.idea_id == row.id)
        .order_by(IdeaNote.created_at, IdeaNote.id)
    )
    sources = db.scalars(
        select(IdeaSource)
        .where(IdeaSource.user_id == owner, IdeaSource.idea_id == row.id)
        .order_by(IdeaSource.created_at, IdeaSource.id)
    )
    return show(db, [row], "idea_id")[0] | {
        "notes": [
            dict(id=n.id, content=n.content, created_at=n.created_at) for n in notes
        ],
        "sources": [
            dict(
                record_id=s.record_id,
                record_date=s.record_date,
                quote=s.quote,
                gone=s.record_id is None,
            )
            for s in sources
        ],
    }


def index(owner, iid, version):
    """Embed an idea locally (no network) so semantic links can include it."""
    if config.embedding_model == "off":
        return
    target = select(Idea).where(
        Idea.user_id == owner, Idea.id == iid, Idea.version == version
    )
    with Session() as db:
        row = db.scalar(target)
        if not row:
            return
        notes = db.scalars(
            select(IdeaNote.content).where(
                IdeaNote.user_id == owner, IdeaNote.idea_id == iid
            )
        ).all()
        body = "\n".join([row.content, *notes])
    try:
        parts = vectors.chunks(body)
    except Exception:
        return
    with Session.begin() as db:
        row = db.scalar(target.with_for_update())
        if not row:
            return
        db.execute(
            delete(IdeaEmbedding).where(
                IdeaEmbedding.user_id == owner, IdeaEmbedding.idea_id == iid
            )
        )
        db.add_all(
            IdeaEmbedding(
                user_id=owner,
                idea_id=iid,
                model=config.embedding_model,
                offset=i,
                embedding=v,
            )
            for i, v in parts
        )
        row.indexed_model = config.embedding_model


def touch(db, row, tasks):
    row.version, row.updated_at = uid(), now()
    assist.forget(db, row.user_id, idea=row.id)
    db.commit()
    tasks.add_task(index, row.user_id, row.id, row.version)
    return detail(db, row)


@router.post("/ideas")
def create_idea(data: IdeaIn, db: DB, user: Me, tasks: BackgroundTasks):
    iid = derived(user.id, "idea", data.client_id) if data.client_id else uid()
    if gone(db, user.id, iid):
        raise HTTPException(410, "这个点子已删除")
    row = Idea(
        id=iid,
        user_id=user.id,
        content=data.content,
        source=data.source,
        starred=data.starred,
    )
    db.add(row)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        existing = own_idea(db, user.id, iid)
        if (existing.content, existing.source) != (
            data.content,
            data.source,
        ) or not context.same(existing, data, "idea_id", db):
            raise HTTPException(409, "这个点子已保存且内容有变化，请先核对点子库")
        return detail(db, existing)
    context.apply(db, row, data, "idea_id")
    add_sources(db, user.id, iid, data.sources)
    db.commit()
    tasks.add_task(index, user.id, iid, row.version)
    return detail(db, row)


@router.post("/ideas/search")
def search_ideas(data: IdeaQuery, db: DB, user: Me):
    if "\x00" in data.q:
        raise HTTPException(422, "请检查搜索词")
    terms = [Idea.user_id == user.id, *data.terms(Idea, user.id)]
    if data.starred is not None:
        terms.append(Idea.starred == data.starred)
    if data.archived is not None:
        terms.append(
            Idea.archived_at.is_not(None) if data.archived else Idea.archived_at.is_(None)
        )
    if q := data.q.strip():
        terms.append(
            or_(
                Idea.content.icontains(q, autoescape=True),
                exists().where(
                    IdeaNote.user_id == user.id,
                    IdeaNote.idea_id == Idea.id,
                    IdeaNote.content.icontains(q, autoescape=True),
                ),
            )
        )
    rows = db.scalars(
        select(Idea)
        .where(*terms)
        .order_by(Idea.updated_at.desc(), Idea.id.desc())
        .offset(data.offset)
        .limit(31)
    ).all()
    return dict(items=show(db, rows[:30], "idea_id"), more=len(rows) > 30)


@router.get("/ideas/{iid}")
def get_idea(iid: str, db: DB, user: Me):
    return detail(db, own_idea(db, user.id, iid))


@router.patch("/ideas/{iid}")
def edit_idea(iid: str, data: IdeaEdit, db: DB, user: Me, tasks: BackgroundTasks):
    row = own_idea(db, user.id, iid, True)
    if data.version != row.version:
        raise HTTPException(409, "点子已在其他地方更新，请刷新后再改")
    if data.content is not None:
        row.content = data.content
    if data.starred is not None:
        row.starred = data.starred
    if data.archived is not None:
        row.archived_at = (row.archived_at or now()) if data.archived else None
    context.apply(db, row, data, "idea_id")
    return touch(db, row, tasks)


@router.post("/ideas/{iid}/notes")
def add_note(iid: str, data: NoteIn, db: DB, user: Me, tasks: BackgroundTasks):
    # Appending never overwrites anything, so it needs no version check.
    row = own_idea(db, user.id, iid, True)
    db.add(IdeaNote(user_id=user.id, idea_id=iid, content=data.content))
    return touch(db, row, tasks)


@router.delete("/ideas/{iid}")
def remove_idea(iid: str, db: DB, user: Me):
    row = own_idea(db, user.id, iid, True)
    assist.forget(db, user.id, idea=iid)
    db.add(Deleted(id=iid, user_id=user.id))
    db.delete(row)
    db.commit()
    return {"ok": True}


# ---------- links ----------


def side(node):
    kind, item = node.split(":")
    return ("record" if kind == "r" else "idea"), item


def columns(prefix, node):
    kind, item = side(node)
    other = "idea" if kind == "record" else "record"
    return {f"{prefix}_{kind}": item, f"{prefix}_{other}": None}


def matches(prefix, node):
    kind, item = side(node)
    return getattr(Link, f"{prefix}_{kind}") == item


def pair(a, b):
    return or_(
        and_(matches("a", a), matches("b", b)), and_(matches("a", b), matches("b", a))
    )


def involves(node):
    return or_(matches("a", node), matches("b", node))


def node_of(link, prefix):
    rid = getattr(link, f"{prefix}_record")
    return f"r:{rid}" if rid else f"i:{getattr(link, prefix + '_idea')}"


def show_link(link):
    return dict(
        id=link.id,
        a=node_of(link, "a"),
        b=node_of(link, "b"),
        label=link.label,
        status=link.status,
        created_at=link.created_at,
        updated_at=link.updated_at,
    )


def exists_node(db, owner, node):
    kind, item = side(node)
    model = Record if kind == "record" else Idea
    return db.scalar(
        select(exists().where(model.user_id == owner, model.id == item))
    )


class LinkIn(BaseModel):
    a: str = Field(pattern=NODE)
    b: str = Field(pattern=NODE)
    label: Label = Field(default=None, max_length=40)
    status: Literal["confirmed", "ignored"] = "confirmed"
    client_id: str | None = Field(default=None, pattern=HEX)


class LinkEdit(BaseModel):
    label: Label = Field(default=None, max_length=40)
    status: Literal["confirmed", "ignored"] | None = None


def make_link(db, owner, a, b, status, name=None, lid=None):
    """Return (link, created). Never duplicates an identical relation."""
    if a == b:
        raise HTTPException(422, "不能把一条内容和它自己关联")
    if lid and gone(db, owner, lid):
        return None, False
    if lid and (
        found := db.scalar(select(Link).where(Link.user_id == owner, Link.id == lid))
    ):
        return found, False
    same = [Link.user_id == owner, pair(a, b), Link.status == status]
    if status == "confirmed":
        same.append(Link.label.is_(None) if name is None else Link.label == name)
    if found := db.scalar(select(Link).where(*same)):
        return found, False
    link = Link(
        id=lid or uid(),
        user_id=owner,
        status=status,
        label=name if status == "confirmed" else None,
        **columns("a", a),
        **columns("b", b),
    )
    db.add(link)
    db.flush()
    return link, True


@router.post("/links")
def create_link(data: LinkIn, db: DB, user: Me):
    for node in (data.a, data.b):
        if not exists_node(db, user.id, node):
            raise HTTPException(404, "找不到要关联的记录或点子")
    lid = derived(user.id, "link", data.client_id) if data.client_id else None
    link, _ = make_link(db, user.id, data.a, data.b, data.status, data.label, lid)
    if not link:
        raise HTTPException(410, "这条关联已取消")
    db.commit()
    return show_link(link)


@router.get("/links")
def list_links(db: DB, user: Me, node: str):
    if not re.match(NODE, node):
        raise HTTPException(422, "节点格式无效")
    rows = db.scalars(
        select(Link)
        .where(Link.user_id == user.id, involves(node))
        .order_by(Link.created_at, Link.id)
    )
    return [show_link(link) for link in rows]


def own_link(db, owner, lid):
    link = db.scalar(
        select(Link).where(Link.user_id == owner, Link.id == lid).with_for_update()
    )
    if not link:
        raise HTTPException(404, "找不到这条关联")
    return link


@router.patch("/links/{lid}")
def edit_link(lid: str, data: LinkEdit, db: DB, user: Me):
    link = own_link(db, user.id, lid)
    if "label" in data.model_fields_set:
        link.label = data.label
    if data.status:
        link.status = data.status
    if link.status == "ignored":
        link.label = None
    link.updated_at = now()
    db.commit()
    return show_link(link)


@router.delete("/links/{lid}")
def remove_link(lid: str, db: DB, user: Me):
    db.delete(own_link(db, user.id, lid))
    db.add(Deleted(id=lid, user_id=user.id))
    db.commit()
    return {"ok": True}


# ---------- import from browser storage (frontend exploreStore.ts, v1) ----------


class LocalSource(BaseModel):
    id: str = Field(max_length=64)
    date: str = ""
    quote: str = Field(default="", max_length=2000)
    gone: bool = False


class LocalIdea(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    text: Text = Field(min_length=1, max_length=4000)
    sources: list[LocalSource] = Field(default=[], max_length=50)
    origins: list[dict] = Field(default=[], max_length=50)
    created: float | None = None


class LocalLink(BaseModel):
    key: str = Field(min_length=1, max_length=200)
    status: Literal["confirmed", "ignored"]
    a: LocalSource
    b: LocalSource


class Revision(BaseModel):
    text: Text = Field(min_length=1, max_length=4000)
    at: float | None = None


class LocalObservation(BaseModel):
    key: str = Field(min_length=1, max_length=200)
    sources: list[LocalSource] = Field(default=[], max_length=50)
    created: float | None = None
    revisions: list[Revision] = Field(default=[], max_length=100)


class LocalState(BaseModel):
    v: Literal[1]
    ideas: list[dict] = Field(default=[], max_length=2000)
    links: list[dict] = Field(default=[], max_length=2000)
    observations: list[dict] = Field(default=[], max_length=2000)


def stamp(ms):
    try:
        return datetime.fromtimestamp(ms / 1000, timezone.utc) if ms else now()
    except (OverflowError, OSError, ValueError):
        return now()


@router.post("/import/local")
def import_local(data: LocalState, db: DB, user: Me, tasks: BackgroundTasks):
    """Copy browser-only explore data to the account. Safe to repeat."""
    owner = user.id
    imported = dict(ideas=0, links=0, observations=0)
    skipped, dropped, fresh = [], 0, []

    def skip(kind, item, reason):
        skipped.append(dict(type=kind, id=str(item)[:200], reason=reason))

    def sources(items):
        nonlocal dropped
        kept = []
        for s in items:
            record = (
                None
                if s.gone or not s.quote
                else db.scalar(
                    select(Record).where(Record.user_id == owner, Record.id == s.id)
                )
            )
            if record and s.quote in record.content:
                kept.append(SourceIn(record_id=record.id, quote=s.quote))
            else:
                dropped += 1
        return kept

    def new_idea(kind, local_id, content, source, items, created, notes=()):
        iid = derived(owner, "idea", local_id)
        if gone(db, owner, iid):
            return skip(kind, local_id, "deleted")
        if db.get(Idea, iid):
            return skip(kind, local_id, "duplicate")
        at = stamp(created)
        db.add(
            Idea(
                id=iid,
                user_id=owner,
                content=content,
                source=source,
                created_at=at,
                updated_at=at,
            )
        )
        db.flush()
        add_sources(db, owner, iid, sources(items))
        for n in notes:
            db.add(
                IdeaNote(
                    user_id=owner, idea_id=iid, content=n.text, created_at=stamp(n.at)
                )
            )
        fresh.append(iid)
        imported["ideas" if kind == "idea" else "observations"] += 1

    for raw in data.ideas:
        try:
            item = LocalIdea.model_validate(raw)
        except ValidationError:
            skip("idea", raw.get("id", "") if isinstance(raw, dict) else "", "invalid")
            continue
        source = "explore" if item.origins else "excerpt" if item.sources else "manual"
        new_idea("idea", item.id, item.text, source, item.sources, item.created)

    for raw in data.observations:
        try:
            item = LocalObservation.model_validate(raw)
        except ValidationError:
            skip("observation", "", "invalid")
            continue
        if not item.revisions:
            # The untouched text was a generated template, not the user's words.
            skip("observation", item.key, "uncorrected")
            continue
        first, *later = item.revisions
        new_idea(
            "observation",
            "observation:" + item.key,
            first.text,
            "explore",
            item.sources,
            first.at or item.created,
            later,
        )

    for raw in data.links:
        try:
            item = LocalLink.model_validate(raw)
        except ValidationError:
            skip("link", "", "invalid")
            continue
        a, b = f"r:{item.a.id}", f"r:{item.b.id}"
        if not all(
            re.match(NODE, n) and exists_node(db, owner, n) for n in (a, b)
        ) or a == b:
            skip("link", item.key, "record_missing")
            continue
        lid = derived(owner, "link", f"import:{item.status}:{item.key}")
        if gone(db, owner, lid):
            skip("link", item.key, "deleted")
            continue
        _, created = make_link(db, owner, a, b, item.status, None, lid)
        if created:
            imported["links"] += 1
        else:
            skip("link", item.key, "duplicate")

    db.commit()
    for iid in fresh:
        tasks.add_task(index, owner, iid, db.get(Idea, iid).version)
    reasons = {}
    for s in skipped:
        reasons[s["reason"]] = reasons.get(s["reason"], 0) + 1
    return dict(
        imported=imported,
        skipped=reasons,
        skipped_items=skipped[:200],
        sources_dropped=dropped,
    )
