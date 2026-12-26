import base64
import hashlib
import secrets
from datetime import date, timedelta, datetime
from typing import Annotated, Literal

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, select, func, or_, Date, cast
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
from . import consent, tags, media
from .db import Tag, TagLink, Media
from .dialogue import respond
from .processing import process
from .search import Query, confirmed_facts, related, retrieve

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
    if request.headers.get("x-journal-owner", user.id) != user.id:
        raise HTTPException(401, "当前账号已变化，请重新打开页面")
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
    return {"name": user.name, "id": user.id}


@app.get("/mode")
def mode():
    return {"provider": config.ai_provider}


class ConsentRequest(BaseModel):
    """The exact outgoing scope. The same body is used by preview and by the
    real request, so the backend can re-derive the descriptor from what is
    actually sent instead of trusting a client-supplied digest."""

    operation: Literal["analyze", "reprocess", "answer"]
    content: str | None = Field(None, max_length=12000)
    attachments: list[media.Upload] | None = Field(None, max_length=8)
    record_id: str | None = None
    version: str | None = None
    q: str | None = Field(None, max_length=600)
    record_date: str | None = None


class ConsentGrant(BaseModel):
    descriptor: str


class ConsentRevoke(BaseModel):
    token: str


PURPOSE_TEXT = {
    "analyze": "整理正文线索并识别本次附件",
    "reprocess": "重新处理本条记录及待处理附件",
    "answer": "依据历史片段回答问题",
}
PURPOSE_LABEL = {
    "analyze": "正文线索整理",
    "vision": "图片识别",
    "transcription": "录音转写",
    "answer": "依据历史片段生成回答",
}


def _dig(text: str | None) -> str:
    return hashlib.sha256((text or "").encode()).hexdigest()[:32]


def consent_meta(db, user, data: ConsentRequest):
    """Backend-derived, content-bound scope. Grants/logs never keep raw text."""
    provider = config.ai_provider
    recipient = consent.recipient_digest()
    parts = ["recipient:" + recipient]
    purposes: set[str] = set()
    types: list[str] = []
    attachments: list[dict] = []
    history: list[dict] = []
    content_text = ""
    scope_text = "仅本次输入"
    answer_scope = None
    if data.operation == "analyze":
        content_text = data.content or ""
        parts.append("record_date:" + _dig(data.record_date))
        if content_text.strip():
            types.append("正文")
            purposes.add("analyze")
            parts.append("content:" + _dig(content_text))
        for a in data.attachments or []:
            blob = a.data or ""
            if not blob:
                # An already stored attachment: bind to its stored bytes too.
                payload = db.scalar(
                    select(Media.payload).where(Media.user_id == user.id, Media.id == a.id)
                )
                blob = base64.b64encode(payload).decode() if payload else ""
            digest = _dig(blob + "|" + a.transcript)
            parts.append(f"att:{a.id}:{a.kind}:{a.analyze}:{digest}")
            attachments.append(
                dict(
                    id=a.id,
                    kind="图片" if a.kind == "image" else "录音",
                    digest=digest[:12],
                    recognize=bool(a.analyze),
                    bytes=len(blob),
                    transcript=a.transcript,
                )
            )
            if a.analyze:
                types.append("图片" if a.kind == "image" else "录音")
                purposes.add("vision" if a.kind == "image" else "transcription")
        if data.record_id:
            parts.append(f"record:{data.record_id}:{data.version or ''}")
        scope_text = "本次正文与附件，不含其他历史记录"
    elif data.operation == "reprocess":
        rid = data.record_id or ""
        row = owned(db, user, rid)
        content_text = row.content
        parts += [f"record:{rid}:{row.version}", "content:" + _dig(row.content)]
        purposes.add("analyze")
        types.append("正文")
        pending = db.execute(
            select(Media.id, Media.kind, Media.payload, Media.transcript).where(
                Media.user_id == user.id,
                Media.record_id == rid,
                Media.status.in_(("pending", "failed", "unsupported")),
            )
        ).all()
        for mid, kind, payload, transcript in pending:
            blob = base64.b64encode(payload).decode() if payload else ""
            digest = _dig(blob + "|" + (transcript or ""))
            parts.append(f"att:{mid}:{kind}:{digest}")
            attachments.append(
                dict(
                    id=str(mid),
                    kind="图片" if kind == "image" else "录音",
                    digest=digest[:12],
                    recognize=True,
                    bytes=len(blob),
                    transcript=transcript or "",
                )
            )
            types.append("图片" if kind == "image" else "录音")
            purposes.add("vision" if kind == "image" else "transcription")
        scope_text = f"本条记录及 {len(pending)} 个待处理附件"
    else:
        q = data.q or ""
        parts.append("q:" + _dig(q))
        purposes.add("answer")
        try:
            hits = retrieve(db, user.id, Query(q=q))
            top = hits["results"][:6]
            facts = confirmed_facts(db, user.id, [x["id"] for x in top])
            answer_scope = dict(
                items=top,
                facts=facts,
                flags={k: hits[k] for k in ("degraded", "changes", "earliest")},
            )
            for x in top:
                parts.append(f"hist:{x['id']}:{x['version']}:{_dig(x['quote'])}")
                shown = []
                for f in facts.get(x["id"], []):
                    parts.append(f"fact:{f['id']}:{_dig(f['fact_content'])}")
                    shown.append(dict(content=f["fact_content"], confirmed=True))
                history.append(
                    dict(record_date=x["record_date"], quote=x["quote"], facts=shown)
                )
            scope_text = f"最多 {len(top)} 条历史记录片段及其已确认记忆"
        except Exception:
            answer_scope = None
            scope_text = "历史片段范围暂不可用"
        types += ["当前问题", "历史片段", "已确认记忆"]
    parts.extend("purpose:" + p for p in sorted(purposes))
    descriptor = consent.fingerprint(provider, data.operation, parts)
    return dict(
        answer_scope=answer_scope,
        # An answer preview whose history retrieval failed cannot be confirmed:
        # there is no exact snapshot to bind the grant to.
        previewable=data.operation != "answer" or answer_scope is not None,
        required=provider != "mock",
        provider=provider,
        purpose=PURPOSE_TEXT[data.operation],
        data_types=types,
        history_scope=scope_text,
        descriptor=descriptor,
        purposes=sorted(purposes),
        display=dict(
            content=content_text,
            question=data.q or "",
            attachments=attachments,
            history=history,
            text_service=f"{config.ai_provider} / {config.deepseek_model}",
            media_service=f"{config.media_base_url or '未配置'} / 图片:{config.vision_model or '未配置'} / 录音:{config.transcription_model or '未配置'}",
            purposes=[PURPOSE_LABEL[p] for p in sorted(purposes)],
        ),
    )


def grant_for(request, db, user, scope: ConsentRequest):
    """Consume the one-shot grant, bound to the freshly derived real scope."""
    meta = consent_meta(db, user, scope)
    return consent.consume(user.id, request.headers.get("x-external-consent"), meta["descriptor"])


def answer_grant(request, db, user, q: str):
    """Consume the grant and keep the exact history snapshot the user confirmed."""
    meta = consent_meta(db, user, ConsentRequest(operation="answer", q=q))
    grant = consent.consume(user.id, request.headers.get("x-external-consent"), meta["descriptor"])
    if meta["answer_scope"] is None:
        return None, None  # history preview failed: consume the token, forbid outbound
    return grant, meta["answer_scope"]


@app.post("/consent/preview")
def consent_preview(data: ConsentRequest, db: DB, user: Me):
    meta = consent_meta(db, user, data)
    if meta["required"] and meta["previewable"]:
        consent.note_preview(user.id, meta["descriptor"], meta["provider"], set(meta["purposes"]))
    return {
        k: meta[k]
        for k in (
            "required", "provider", "purpose", "data_types",
            "history_scope", "descriptor", "purposes", "display",
        )
    }


@app.post("/consent")
def consent_issue(data: ConsentGrant, db: DB, user: Me):
    pending = consent.take_preview(user.id, data.descriptor)
    if not pending:
        raise HTTPException(409, "发送范围已变化，请重新确认")
    token = consent.issue(
        user.id, config.ai_provider, data.descriptor, set(pending["purposes"]), pending["recipient"]
    )
    return {"token": token, "descriptor": data.descriptor}


@app.post("/consent/revoke")
def consent_revoke(data: ConsentRevoke, user: Me):
    consent.revoke(user.id, data.token)
    return {"ok": True}


class Entry(BaseModel):
    content: str = Field(max_length=12000, pattern=r"^[^\x00]*$")
    record_date: date
    version: str | None = None
    event_start: datetime | None = None
    event_end: datetime | None = None
    marks: list[tags.Mark] | None = Field(None, max_length=100)
    body_choices: dict[str, tags.Kind] = Field(default_factory=dict, max_length=100)
    attachments: list[media.Upload] | None = Field(None, max_length=8)

    def validate_input(self):
        if not self.content.strip() and not self.attachments:
            raise HTTPException(422, "请写下内容或添加附件")
        if any(x and x.tzinfo for x in (self.event_start, self.event_end)) or (
            self.event_end
            and (not self.event_start or self.event_end < self.event_start)
        ):
            raise HTTPException(422, "请检查事件起止时间")


def enrich(db, row, data):
    row.markdown = "v1"
    for key in ("event_start", "event_end"):
        if key in data.model_fields_set:
            setattr(row, key, getattr(data, key))
    if row.event_end and (not row.event_start or row.event_end < row.event_start):
        raise HTTPException(422, "事件结束时间早于开始时间")
    tags.assign(db, row, data.marks, data.body_choices)
    media.attach(db, row, data.attachments)


def owned(db, user, rid, lock=False):
    stmt = select(Record).where(Record.id == rid, Record.user_id == user.id)
    row = db.scalar(stmt.with_for_update() if lock else stmt)
    if not row:
        raise HTTPException(404, "找不到这条记录")
    return row


def save(db, row, tasks, extract=True, grant=None):
    db.add(row)
    db.commit()
    # Background tasks inherit the consumed grant; without one they only do
    # local processing, so no /retry, task or other route can bypass consent.
    if extract:
        tasks.add_task(process, row.user_id, row.id, row.version, grant)
    tasks.add_task(media.process, row.user_id, row.id, row.version, grant)
    return row


def entry_scope(data, rid=None) -> ConsentRequest:
    """Rebuild the consent scope from the real request body, never from client claims."""
    return ConsentRequest(
        operation="analyze",
        content=data.content,
        attachments=data.attachments,
        record_date=data.record_date.isoformat(),
        record_id=rid,
        version=data.version if rid else None,
    )


class NewEntry(Entry):
    draft_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")


@app.post("/records")
def create(data: NewEntry, request: Request, db: DB, user: Me, tasks: BackgroundTasks):
    data.validate_input()
    grant = grant_for(request, db, user, entry_scope(data))
    row = Record(user_id=user.id, content=data.content, record_date=data.record_date)
    if data.draft_id:
        row.id = digest(user.id + ":" + data.draft_id)[:32]
        row.draft_digest = digest(data.model_dump_json())
    db.add(row)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        if not data.draft_id:
            raise
        existing = owned(db, user, row.id)
        if (existing.content, existing.record_date) != (
            data.content,
            data.record_date,
        ) or (existing.draft_digest and existing.draft_digest != row.draft_digest):
            raise HTTPException(409, "此草稿已提交且记录有变化，请先核对我的记录")
        return existing
    enrich(db, row, data)
    return save(db, row, tasks, grant=grant)


@app.get("/tags")
def all_tags(db: DB, user: Me):
    return tags.list_tags(db, user.id)


@app.post("/tags")
def new_tag(data: tags.Label, db: DB, user: Me):
    tag = tags.ensure(db, user.id, data.kind, data.name)
    db.commit()
    return tag


@app.patch("/tags/{tid}")
def update_tag(tid: str, data: tags.Label, db: DB, user: Me):
    tag = tags.get(db, user.id, tid)
    tag.kind, tag.name, tag.normalized = data.kind, data.name, tags.norm(data.name)
    try:
        db.commit()
    except IntegrityError:
        raise HTTPException(409, "同类中已有此标签，请选择合并")
    return tag


@app.delete("/tags/{tid}")
def delete_tag(tid: str, db: DB, user: Me):
    db.delete(tags.get(db, user.id, tid))
    db.commit()
    return {"ok": True}


@app.post("/tags/{tid}/merge/{target}")
def merge_tags(tid: str, target: str, db: DB, user: Me):
    return tags.merge(db, user.id, tid, target)


@app.get("/media-capabilities")
def capabilities(user: Me):
    return media.capabilities()


@app.get("/media/{mid}")
def download(mid: str, db: DB, user: Me):
    m = db.scalar(select(Media).where(Media.user_id == user.id, Media.id == mid))
    if not m:
        raise HTTPException(404, "找不到附件")
    return Response(
        content=m.payload,
        media_type=m.mime,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'",
        },
    )


@app.get("/records")
def timeline(db: DB, user: Me, offset: int = 0):
    return db.scalars(
        select(Record)
        .where(Record.user_id == user.id)
        .order_by(Record.record_date.desc(), Record.created_at.desc(), Record.id.desc())
        .offset(max(0, offset))
        .limit(30)
    ).all()


class Browse(BaseModel):
    q: str = Field(default="", max_length=400)
    start: date | None = None
    end: date | None = None
    offset: int = Field(default=0, ge=0, le=2147483647)

    def scope(self, owner, event_dates=False):
        if "\x00" in self.q or (self.start and self.end and self.start > self.end):
            raise HTTPException(422, "请检查搜索词或日期范围")
        terms = [Record.user_id == owner]
        if event_dates:
            begin = cast(Record.event_start, Date)
            finish = func.coalesce(cast(Record.event_end, Date), begin)
            terms.append(begin.is_not(None))
            if self.start:
                terms.append(finish >= self.start)
            if self.end:
                terms.append(begin <= self.end)
            return terms
        if self.start:
            terms.append(Record.record_date >= self.start)
        if self.end:
            terms.append(Record.record_date <= self.end)
        return terms


class ArchiveQuery(Browse):
    day: date | None = None
    calendar: bool = False
    event_dates: bool = False
    tag_ids: list[str] = Field(default_factory=list, max_length=20)
    record_type: Literal["", "text", "audio", "image"] = ""


@app.post("/archive")
def archive(data: ArchiveQuery, db: DB, user: Me):
    terms = data.scope(user.id, data.event_dates and not data.calendar)
    if data.q.strip():
        terms.append(Record.content.icontains(data.q.strip(), autoescape=True))
    for tid in data.tag_ids:
        terms.append(
            select(TagLink.id)
            .where(
                TagLink.record_id == Record.id,
                TagLink.user_id == user.id,
                TagLink.tag_id == tid,
            )
            .exists()
        )
    if data.record_type:
        files = select(Media.id).where(
            Media.user_id == user.id, Media.record_id == Record.id
        )
        terms.append(
            ~files.exists()
            if data.record_type == "text"
            else files.where(Media.kind == data.record_type).exists()
        )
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
    return dict(items=rows[:30], more=len(rows) > 30, days=days)


class TagBatch(BaseModel):
    ids: list[str] = Field(default_factory=list, max_length=30)


@app.post("/archive/tags")
def archive_tags(data: TagBatch, db: DB, user: Me):
    """One account-scoped batch query for all visible archive row labels."""
    if not data.ids:
        return {"labels": {}}
    wanted = set(data.ids)
    rows = db.execute(
        select(TagLink.record_id, Tag.name)
        .join(Tag, TagLink.tag_id == Tag.id)
        .join(Record, Record.id == TagLink.record_id)
        .where(
            TagLink.user_id == user.id,
            Tag.user_id == user.id,
            Record.user_id == user.id,
            TagLink.record_id.in_(wanted),
        )
        .order_by(TagLink.created_at, Tag.name)
    ).all()
    labels: dict[str, list[str]] = {rid: [] for rid in wanted}
    seen: dict[str, set[str]] = {rid: set() for rid in wanted}
    for rid, name in rows:
        if name not in seen[rid]:
            seen[rid].add(name)
            labels[rid].append(name)
    return {"labels": labels}


class MemoryQuery(Browse):
    status: Literal["pending", "confirmed", "corrected", "rejected", "ignored"] = (
        "pending"
    )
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
            Fact.confidence,
            Fact.source_kind,
            Fact.media_id,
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
            "source_kind": fact.source_kind,
            "media_id": fact.media_id,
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
        "marks": tags.details(db, row),
        "attachments": media.details(db, row),
        "related": related(db, user.id, rid, facts),
    }


@app.put("/records/{rid}")
def edit(
    rid: str, data: Entry, request: Request, db: DB, user: Me, tasks: BackgroundTasks
):
    row = owned(db, user, rid, True)
    grant = grant_for(request, db, user, entry_scope(data, rid))
    if data.version != row.version:
        raise HTTPException(409, "记录已变化，请重新打开后编辑")
    data.validate_input()
    replace = (row.content, row.record_date) != (data.content, data.record_date)
    if replace:
        media.invalidate(db, row, None)
        db.execute(
            delete(Embedding).where(
                Embedding.record_id == rid, Embedding.user_id == user.id
            )
        )
        row.indexed_model = None
        row.processing_status = "pending"
    row.content, row.record_date = data.content, data.record_date
    row.version, row.updated_at, row.draft_digest = uid(), now(), "edited"
    enrich(db, row, data)
    return save(db, row, tasks, replace or row.processing_status == "pending", grant)


@app.delete("/records/{rid}")
def remove(rid: str, db: DB, user: Me):
    db.delete(owned(db, user, rid, True))
    db.commit()
    return {"ok": True}


@app.post("/records/{rid}/retry")
def retry(rid: str, request: Request, db: DB, user: Me, tasks: BackgroundTasks):
    row = owned(db, user, rid, True)
    grant = grant_for(request, db, user, ConsentRequest(operation="reprocess", record_id=rid))
    for m in db.scalars(
        select(Media).where(
            *media.scope(row), Media.status.in_(["failed", "unsupported"])
        )
    ):
        m.status = "pending"
    row.version, row.processing_status = uid(), "pending"
    return save(db, row, tasks, grant=grant)


class Review(BaseModel):
    status: Literal["confirmed", "rejected", "pending", "ignored"]
    kind: tags.Kind | None = None
    content: str | None = Field(default=None, max_length=300, pattern=r"\S")
    expected_status: str | None = None
    expected_content: str | None = None


@app.patch("/records/{rid}/facts/{fid}")
def review(rid: str, fid: str, data: Review, db: DB, user: Me):
    row = owned(db, user, rid, True)
    f = apply_review(db, user, row, fid, data)
    db.commit()
    return f


class BatchItem(Review):
    id: str


@app.post("/records/{rid}/confirm")
def batch(rid: str, items: list[BatchItem], db: DB, user: Me):
    if not 1 <= len(items) <= 160 or any(
        x.status != "confirmed" or x.content or x.kind for x in items
    ):
        raise HTTPException(422, "请选择待确认记忆")
    row = owned(db, user, rid, True)
    for item in items:
        item.expected_status = "pending"
        apply_review(db, user, row, item.id, item)
    db.commit()
    return {"ok": True}


def apply_review(db, user, row, fid, data):
    rid = row.id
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
    if data.kind:
        f.fact_type = data.kind
    f.confirmation_status = data.status
    tags.sync_fact(db, row, f)
    db.add(
        Feedback(
            user_id=user.id,
            record_id=rid,
            target=fid,
            action="corrected"
            if data.content is not None or data.kind
            else data.status,
        )
    )
    return f


@app.post("/search")
def search(data: Query, db: DB, user: Me):
    return retrieve(db, user.id, data)


@app.post("/chat")
def chat(data: Query, request: Request, db: DB, user: Me):
    grant, snapshot = answer_grant(request, db, user, data.q)
    return respond(db, user.id, data, grant, snapshot)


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
