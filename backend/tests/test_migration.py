"""Upgrade real old-schema data, check it, downgrade, upgrade again."""

import os
import subprocess
import sys
import uuid
from pathlib import Path

from app.db import engine
from sqlalchemy import create_engine, text

OLD = "814559f4d8b9"
FACTS = [
    # id, type, content, quote, status, feedback action
    ("f1", "topic", "跨领域探索", "人工智能", "confirmed", "corrected"),
    ("f2", "emotion", "焦虑", "焦虑", "rejected", "rejected"),
    ("f3", "time", "最近", "最近", "pending", None),
    ("f4", "preference", "对技术感兴趣", "对技术感兴趣", "pending", None),
    ("f5", "time", "以前", "以前", "pending", "pending"),
    ("f6", "activity", "学习", "学习", "confirmed", "confirmed"),
]


def alembic(url, *args):
    env = dict(os.environ, DATABASE_URL=url)
    subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=Path(__file__).resolve().parents[1],
        env=env,
        check=True,
        capture_output=True,
    )


def snapshot(db):
    return dict(
        users=db.execute(text("SELECT id, name FROM users ORDER BY id")).all(),
        records=db.execute(
            text("SELECT id, content, record_date, version FROM records ORDER BY id")
        ).all(),
        facts=db.execute(
            text(
                "SELECT id, fact_type, fact_content, source_quote, confirmation_status"
                " FROM extracted_facts ORDER BY id"
            )
        ).all(),
        feedback=db.execute(
            text("SELECT target, action FROM feedback ORDER BY target")
        ).all(),
    )


def test_upgrade_downgrade_keeps_reviewed_memories():
    name = "slowly_test_mig_" + uuid.uuid4().hex[:12]
    url = engine.url.set(database=name).render_as_string(hide_password=False)
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as admin:
        admin.exec_driver_sql(f"CREATE DATABASE {name}")
    other = create_engine(url)
    try:
        alembic(url, "upgrade", OLD)
        with other.begin() as db:
            db.execute(text(
                "INSERT INTO users VALUES ('旧用户', 'x', 'u1', now())"
            ))
            db.execute(text(
                "INSERT INTO records (user_id, content, updated_at, record_date,"
                " processing_status, version, id, created_at) VALUES ('u1',"
                " '最近学习人工智能，有点焦虑，对技术感兴趣。以前不是这样。', now(),"
                " '2026-11-16', 'ready', 'v1', 'r1', now())"
            ))
            for fid, kind, content, quote, status, action in FACTS:
                db.execute(
                    text(
                        "INSERT INTO extracted_facts VALUES ('r1', 'u1', 'mock', :k,"
                        " :c, :q, 0.5, :s, :i, now())"
                    ),
                    dict(k=kind, c=content, q=quote, s=status, i=fid),
                )
                if action:
                    db.execute(
                        text(
                            "INSERT INTO feedback VALUES ('u1', 'r1', :t, :a,"
                            " :i, now())"
                        ),
                        dict(t=fid, a=action, i="fb" + fid),
                    )
        with other.connect() as db:
            before = snapshot(db)

        alembic(url, "upgrade", "head")
        with other.connect() as db:
            assert snapshot(db) == before  # hidden kinds are kept, not deleted
            row = db.execute(
                text("SELECT emotions, place_name, weather, occurred_at FROM records")
            ).one()
            assert row == ([], None, None, None)
        with other.begin() as db:
            db.execute(text(
                "INSERT INTO ideas (user_id, content, updated_at, version, source,"
                " starred, id, created_at) VALUES ('u1', '新点子', now(), 'v',"
                " 'manual', false, 'i1', now())"
            ))

        alembic(url, "downgrade", OLD)
        with other.connect() as db:
            assert snapshot(db) == before
            assert db.execute(text("SELECT to_regclass('ideas')")).scalar() is None

        alembic(url, "upgrade", "head")
        alembic(url, "check")
        with other.connect() as db:
            assert snapshot(db) == before
    finally:
        other.dispose()
        with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as admin:
            admin.exec_driver_sql(f"DROP DATABASE IF EXISTS {name} WITH (FORCE)")
