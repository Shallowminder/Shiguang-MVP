import secrets
from datetime import date, timedelta
from typing import Literal

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import BackgroundTasks, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, select, func, or_, update
from sqlalchemy.exc import IntegrityError

from . import assist, context, explore, ideas
from .context import ContextIn, Filters, show
from .db import (
    Deleted,
    Embedding,
    Fact,
    Feedback,
    IdeaSource,
    Login,
    Record,
    User,
    config,
    now,
    uid,
)
from .deps import DB, Me, cookie, digest, owned
from .dialogue import respond
from .processing import process
from .search import Query, related, retrieve, visible

app = FastAPI(title="拾光", docs_url=None, redoc_url=None)
for module in (context, ideas, explore):
    app.include_router(module.router)
passwords = PasswordHasher()


@app.middleware("http")
async def guard(request: Request, call_next):
    if (
        request.method not in ("GET", "HEAD")
        and request.headers.get("x-journal") != "1"
    ):
        return JSONResponse({"detail": "请求来源无效"}, status_code=403)
    response = await call_next(request)
    response.headers["Cache-Control"] = "private, no-store"
    return response


@app.exception_handler(RequestValidationError)
async def invalid(request, exc):
    return JSONResponse({"detail": "请检查输入长度、日期与格式"}, status_code=422)


class Credentials(BaseModel):
    name: str = Field(min_length=2, max_length=40, pattern=r"^[\p{L}\p{N}_.-]+$")
    password: str = Field(min_length=8, max_length=128)


def sign_in(user, db, response):
    token = secrets.token_urlsafe(32)
    db.add(Login(id=digest(token), user_id=user.id, expires=now() + timedelta(days=7)))
    db.execute(delete(Login).where(Login.expires <= now()))
    db.commit()
    response.set_cookie(
        cookie,
        token,
        max_age=604800,
        httponly=True,
        samesite="strict",
        secure=config.cookie_secure,
    )
    return {"name": user.name}


@app.post("/register")
def register(data: Credentials, db: DB, response: Response):
    user = User(name=data.name, password_hash=passwords.hash(data.password))
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        raise HTTPException(409, "该用户名已注册")
    return sign_in(user, db, response)


@app.post("/login")
def login(data: Credentials, db: DB, response: Response):
    user = db.scalar(select(User).where(User.name == data.name))
    try:
        if user and passwords.verify(user.password_hash, data.password):
            return sign_in(user, db, response)
    except VerifyMismatchError:
        pass
    raise HTTPException(401, "用户名或密码错误")


@app.post("/logout")
def logout(request: Request, db: DB, response: Response):
    db.execute(delete(Login).where(Login.id == digest(request.cookies.get(cookie, ""))))
    db.commit()
    response.delete_cookie(cookie)


@app.get("/me")
def me(user: Me):
    return {"name": user.name, "id": user.id}


@app.get("/mode")
def mode():
    return {"provider": config.ai_provider}


class Entry(ContextIn):
    content: str = Field(min_length=1, max_length=12000)
    record_date: date
    version: str | None = None

    @field_validator("content")
    @classmethod
    def nonempty(cls, v):
        if not v.strip() or "\x00" in v:
            raise ValueError("empty")
        return v


def save(db, row, tasks):
    db.add(row)
    db.commit()
    tasks.add_task(process, row.user_id, row.id, row.version)
    return show(db, [row])[0]


class NewEntry(Entry):
    draft_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")


@app.post("/records")
def create(data: NewEntry, db: DB, user: Me, tasks: BackgroundTasks):
    row = Record(user_id=user.id, content=data.content, record_date=data.record_date)
    if data.draft_id:
        row.id = digest(user.id + ":" + data.draft_id)[:32]
    db.add(row)
    try:
        db.flush()
    except IntegrityError:
        # Replaying a lost response must not schedule a second extraction.
        db.rollback()
        existing = owned(db, user, row.id)
        if (existing.content, existing.record_date) != (
            data.content,
            data.record_date,
        ) or not context.same(existing, data, "record_id", db):
            raise HTTPException(409, "此草稿已提交且记录有变化，请先核对我的记录")
        return show(db, [existing])[0]
    # After the flush, which waits for a concurrent delete of the same id.
    if ideas.gone(db, user.id, row.id):
        raise HTTPException(410, "这条记录已被删除，未重新创建")
    context.apply(db, row, data, "record_id")
    context.local_date_matches(row)
    return save(db, row, tasks)


@app.get("/records")
def timeline(db: DB, user: Me, offset: int = 0):
    return show(
        db,
        db.scalars(
            select(Record)
            .where(Record.user_id == user.id)
            .order_by(
                Record.record_date.desc(), Record.created_at.desc(), Record.id.desc()
            )
            .offset(max(0, offset))
            .limit(30)
        ),
    )


class Browse(BaseModel):
    q: str = Field(default="", max_length=400)
    start: date | None = None
    end: date | None = None
    offset: int = Field(default=0, ge=0, le=2147483647)

    def scope(self, owner):
        if "\x00" in self.q or (self.start and self.end and self.start > self.end):
            raise HTTPException(422, "请检查搜索词或日期范围")
        terms = [Record.user_id == owner]
        if self.start:
            terms.append(Record.record_date >= self.start)
        if self.end:
            terms.append(Record.record_date <= self.end)
        return terms


class ArchiveQuery(Browse, Filters):
    day: date | None = None
    calendar: bool = False


@app.post("/archive")
def archive(data: ArchiveQuery, db: DB, user: Me):
    terms = data.scope(user.id) + data.terms(Record, user.id)
    if data.q.strip():
        terms.append(Record.content.icontains(data.q.strip(), autoescape=True))
    days = {}
    if data.calendar:
        if not data.start or not data.end or (data.end - data.start).days > 31:
            raise HTTPException(422, "日历一次最多查看一个月")
        days = {
            day.isoformat(): count
            for day, count in db.execute(
                select(Record.record_date, func.count())
                .where(*terms)
                .group_by(Record.record_date)
            )
        }
    if data.day:
        terms.append(Record.record_date == data.day)
    rows = db.scalars(
        select(Record)
        .where(*terms)
        .order_by(Record.record_date.desc(), Record.created_at.desc(), Record.id.desc())
        .offset(data.offset)
        .limit(31)
    ).all()
    return dict(items=show(db, rows[:30]), more=len(rows) > 30, days=days)


class MemoryQuery(Browse):
    status: Literal["pending", "confirmed", "corrected", "rejected"] = "pending"
    kind: str = Field(default="", max_length=24, pattern=r"^[a-z_]*$")
    compare: bool = False


@app.post("/memories")
def memories(data: MemoryQuery, db: DB, user: Me):
    corrected = (
        select(Feedback.id)
        .where(
            Feedback.user_id == user.id,
            Feedback.record_id == Fact.record_id,
            Feedback.target == Fact.id,
            Feedback.action == "corrected",
        )
        .exists()
    )
    terms = data.scope(user.id)
    terms.extend(
        [
            Fact.user_id == user.id,
            visible(user.id),
            Fact.confirmation_status
            == ("confirmed" if data.status == "corrected" else data.status),
        ]
    )
    if data.status == "corrected":
        terms.append(corrected)
    if data.kind:
        terms.append(Fact.fact_type == data.kind)
    if data.q.strip():
        terms.append(
            or_(
                Fact.fact_content.icontains(data.q.strip(), autoescape=True),
                Fact.source_quote.icontains(data.q.strip(), autoescape=True),
            )
        )
    stmt = (
        select(
            Fact.id,
            Fact.record_id,
            Record.record_date,
            Fact.fact_type,
            Fact.confirmation_status,
            Fact.fact_content,
            Fact.source_quote,
            Fact.provider,
            corrected.label("user_corrected"),
        )
        .join(Record, Record.id == Fact.record_id)
        .where(*terms)
    )
    order = [Record.record_date, Record.created_at, Fact.created_at, Fact.id]
    newest = stmt.order_by(*(col.desc() for col in order))
    if data.compare:
        if data.status not in ("confirmed", "corrected") or not (
            data.kind or data.q.strip()
        ):
            raise HTTPException(422, "请先选择已确认记忆的类别或关键词")
        first = db.execute(stmt.order_by(*order).limit(1)).mappings().first()
        last = db.execute(newest.limit(1)).mappings().first()
        items = (
            [first, last]
            if first and last and first.record_date < last.record_date
            else []
        )
        return dict(items=items, more=False)
    rows = db.execute(newest.offset(data.offset).limit(21)).mappings().all()
    return dict(items=rows[:20], more=len(rows) > 20)


@app.get("/records/{rid}")
def detail(rid: str, db: DB, user: Me):
    row = owned(db, user, rid)
    facts = db.scalars(
        select(Fact)
        .where(Fact.user_id == user.id, Fact.record_id == rid, visible(user.id))
        .order_by(Fact.created_at, Fact.id)
    ).all()
    corrected = set(
        db.scalars(
            select(Feedback.target).where(
                Feedback.user_id == user.id,
                Feedback.record_id == rid,
                Feedback.action == "corrected",
            )
        ).all()
    )
    fact_items = [
        {
            "id": fact.id,
            "provider": fact.provider,
            "fact_type": fact.fact_type,
            "fact_content": fact.fact_content,
            "source_quote": fact.source_quote,
            "confidence": fact.confidence,
            "confirmation_status": fact.confirmation_status,
            "user_corrected": fact.id in corrected,
        }
        for fact in facts
    ]
    return {
        "record": show(db, [row])[0],
        "facts": fact_items,
        "related": show(db, related(db, user.id, rid, facts)),
    }


@app.put("/records/{rid}")
def edit(rid: str, data: Entry, db: DB, user: Me, tasks: BackgroundTasks):
    row = owned(db, user, rid, True)
    if data.version != row.version:
        raise HTTPException(409, "记录已变化，请重新打开后编辑")
    rewritten = data.content != row.content
    context.apply(db, row, data, "record_id")
    row.record_date = data.record_date
    context.local_date_matches(row)
    row.version, row.updated_at = uid(), now()
    assist.forget(db, user.id, record=rid)
    if rewritten:
        # Keep every fact whose quote survives the edit; the user's reviews of
        # those stay too. Unreviewed ones are refreshed by process().
        scope = (Fact.user_id == user.id, Fact.record_id == rid)
        kept = [
            f.id
            for f in db.scalars(select(Fact).where(*scope))
            if f.source_quote in data.content
        ]
        db.execute(delete(Fact).where(*scope, Fact.id.not_in(kept)))
        db.execute(
            delete(Feedback).where(
                Feedback.user_id == user.id,
                Feedback.record_id == rid,
                Feedback.target.not_in(kept),
            )
        )
        db.execute(
            delete(Embedding).where(
                Embedding.record_id == rid, Embedding.user_id == user.id
            )
        )
        row.content, row.processing_status, row.indexed_model = (
            data.content,
            "pending",
            None,
        )
    elif row.processing_status != "pending":
        db.commit()
        return show(db, [row])[0]
    # A pending run keyed to the old version would stop, so restart it.
    return save(db, row, tasks)


@app.delete("/records/{rid}")
def remove(rid: str, db: DB, user: Me):
    row = owned(db, user, rid, True)
    # Ideas keep their own text; excerpts of the deleted record are emptied.
    db.execute(
        update(IdeaSource)
        .where(IdeaSource.user_id == user.id, IdeaSource.record_id == rid)
        .values(record_id=None, quote="")
    )
    assist.forget(db, user.id, record=rid)
    db.add(Deleted(id=rid, user_id=user.id))
    db.delete(row)
    db.commit()
    return {"ok": True}


@app.post("/records/{rid}/retry")
def retry(rid: str, db: DB, user: Me, tasks: BackgroundTasks):
    row = owned(db, user, rid, True)
    row.version, row.processing_status = uid(), "pending"
    assist.forget(db, user.id, record=rid)
    return save(db, row, tasks)


class Review(BaseModel):
    status: Literal["confirmed", "rejected", "pending"]
    content: str | None = Field(default=None, max_length=300, pattern=r"\S")
    expected_status: str | None = None
    expected_content: str | None = None


@app.patch("/records/{rid}/facts/{fid}")
def review(rid: str, fid: str, data: Review, db: DB, user: Me):
    owned(db, user, rid, True)
    f = db.scalar(
        select(Fact).where(
            Fact.user_id == user.id, Fact.record_id == rid, Fact.id == fid
        )
    )
    if not f:
        raise HTTPException(404, "找不到这条信息")
    if (
        data.expected_status is not None
        and f.confirmation_status != data.expected_status
        or data.expected_content is not None
        and f.fact_content != data.expected_content
    ):
        raise HTTPException(409, "记忆已在其他页面更新，请核对后重新操作")
    if data.content and "\x00" in data.content:
        raise HTTPException(422, "输入包含无效字符")
    if data.content is not None:
        f.fact_content = data.content.strip()
    f.confirmation_status = data.status
    # Memory dialogue sends confirmed memories, so its saved answers are stale.
    assist.forget(db, user.id, record=rid)
    db.add(
        Feedback(
            user_id=user.id,
            record_id=rid,
            target=fid,
            action="corrected" if data.content is not None else data.status,
        )
    )
    db.commit()
    return f


@app.post("/search")
def search(data: Query, db: DB, user: Me):
    return retrieve(db, user.id, data)


@app.post("/chat")
def chat(data: Query, db: DB, user: Me):
    return respond(db, user.id, data)


class Rating(BaseModel):
    answer_id: str = Field(pattern="^[0-9a-f]{32}$")
    action: Literal["helpful", "unhelpful"]
    record_id: str


@app.post("/feedback")
def rate(data: Rating, db: DB, user: Me):
    owned(db, user, data.record_id, True)
    db.add(
        Feedback(
            user_id=user.id,
            record_id=data.record_id,
            target=data.answer_id,
            action=data.action,
        )
    )
    db.commit()
    return {"ok": True}
