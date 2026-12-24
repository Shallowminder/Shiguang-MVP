"""Request dependencies shared by every router: database session and account."""

import hashlib
from typing import Annotated

from fastapi import Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session as DBSession

from .db import Login, Record, User, now, session

DB = Annotated[DBSession, Depends(session)]
cookie = "slowly_session"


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


def owned(db, user, rid, lock=False):
    stmt = select(Record).where(Record.id == rid, Record.user_id == user.id)
    row = db.scalar(stmt.with_for_update() if lock else stmt)
    if not row:
        raise HTTPException(404, "找不到这条记录")
    return row
