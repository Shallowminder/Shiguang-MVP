import hashlib
import secrets
from datetime import date, timedelta
from typing import Annotated, Literal

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session as DBSession

from .db import (
    Embedding,
    Fact,
    Feedback,
    Login,
    Record,
    User,
    config,
    now,
    session,
    uid,
)
from .dialogue import respond
from .processing import process
from .search import Query, related, retrieve

app = FastAPI(title="拾光", docs_url=None, redoc_url=None)
DB = Annotated[DBSession, Depends(session)]
passwords = PasswordHasher()
cookie = "slowly_session"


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


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def current(request: Request, db: DB):
    user = db.scalar(
        select(User)
        .join(Login)
        .where(
            Login.id == digest(request.cookies.get(cookie, "")), Login.expires > now()
        )
    )
    if not user:
        raise HTTPException(401, "请先登录")
    return user


Me = Annotated[User, Depends(current)]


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
    return {"name": user.name}


@app.get("/mode")
def mode():
    return {"provider": config.ai_provider}


class Entry(BaseModel):
    content: str = Field(min_length=1, max_length=12000)
    record_date: date
    version: str | None = None

    @field_validator("content")
    @classmethod
    def nonempty(cls, v):
        if not v.strip() or "\x00" in v:
            raise ValueError("empty")
        return v


def owned(db, user, rid, lock=False):
    stmt = select(Record).where(Record.id == rid, Record.user_id == user.id)
    row = db.scalar(stmt.with_for_update() if lock else stmt)
    if not row:
        raise HTTPException(404, "找不到这条记录")
    return row


def save(db, row, tasks):
    db.add(row)
    db.commit()
    tasks.add_task(process, row.user_id, row.id, row.version)
    return row


@app.post("/records")
def create(data: Entry, db: DB, user: Me, tasks: BackgroundTasks):
    return save(
        db,
        Record(user_id=user.id, content=data.content, record_date=data.record_date),
        tasks,
    )


@app.get("/records")
def timeline(db: DB, user: Me, offset: int = 0):
    return db.scalars(
        select(Record)
        .where(Record.user_id == user.id)
        .order_by(Record.record_date.desc(), Record.created_at.desc())
        .offset(max(0, offset))
        .limit(30)
    ).all()


@app.get("/records/{rid}")
def detail(rid: str, db: DB, user: Me):
    row = owned(db, user, rid)
    facts = db.scalars(
        select(Fact)
        .where(Fact.user_id == user.id, Fact.record_id == rid)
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
        "record": row,
        "facts": fact_items,
        "related": related(db, user.id, rid, facts),
    }


@app.put("/records/{rid}")
def edit(rid: str, data: Entry, db: DB, user: Me, tasks: BackgroundTasks):
    row = owned(db, user, rid, True)
    if data.version != row.version:
        raise HTTPException(409, "记录已变化，请重新打开后编辑")
    for table in (Embedding, Fact, Feedback):
        db.execute(
            delete(table).where(table.record_id == rid, table.user_id == user.id)
        )
    row.content, row.record_date = data.content, data.record_date
    row.version, row.updated_at, row.processing_status, row.indexed_model = (
        uid(),
        now(),
        "pending",
        None,
    )
    return save(db, row, tasks)


@app.delete("/records/{rid}")
def remove(rid: str, db: DB, user: Me):
    db.delete(owned(db, user, rid, True))
    db.commit()
    return {"ok": True}


@app.post("/records/{rid}/retry")
def retry(rid: str, db: DB, user: Me, tasks: BackgroundTasks):
    row = owned(db, user, rid, True)
    row.version, row.processing_status = uid(), "pending"
    return save(db, row, tasks)


class Review(BaseModel):
    status: Literal["confirmed", "rejected", "pending"]
    content: str | None = Field(default=None, max_length=300, pattern=r"\S")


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
    if data.content and "\x00" in data.content:
        raise HTTPException(422, "输入包含无效字符")
    if data.content is not None:
        f.fact_content = data.content.strip()
    f.confirmation_status = data.status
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
