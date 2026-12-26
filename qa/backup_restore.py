"""SG-02: synthetic PostgreSQL round trip. No external database parameters."""

import io
import os
import shutil
import subprocess
import sys
import tempfile
import wave
from datetime import date
from pathlib import Path

import psycopg
from PIL import Image

BACKEND = Path(__file__).resolve().parents[1] / "backend"


def seed():
    from app.db import Fact, Feedback, Media, Record, Session, Tag, TagLink, User

    png, wav = io.BytesIO(), io.BytesIO()
    Image.new("RGB", (2, 2), "orange").save(png, "PNG")
    with wave.open(wav, "wb") as audio:
        audio.setparams((1, 2, 8000, 0, "NONE", "NONE"))
        audio.writeframes(bytes(1600))
    with Session.begin() as db:
        for owner in ("a", "b"):
            db.add(User(id=owner, name=owner, password_hash="unused"))
            db.flush()
            scope = dict(user_id=owner, record_id=owner)
            db.add(
                Record(
                    id=owner,
                    user_id=owner,
                    content=f"**{owner}**\n上海 #旅行",
                    record_date=date(2024, 2, 29),
                    processing_status="ready",
                )
            )
            db.add(
                Tag(
                    id=owner,
                    user_id=owner,
                    name="上海",
                    normalized="上海",
                    kind="location",
                )
            )
            db.flush()
            for kind, mime, data in [
                ("image", "image/png", png),
                ("audio", "audio/wav", wav),
            ]:
                db.add(
                    Media(
                        **scope,
                        id=owner + kind,
                        kind=kind,
                        mime=mime,
                        payload=data.getvalue(),
                        status="ready",
                        transcript="上海" if kind == "audio" else "",
                    )
                )
            for status in ("confirmed", "pending", "rejected"):
                db.add(
                    Fact(
                        **scope,
                        id=owner + status,
                        provider="mock",
                        fact_type="location",
                        fact_content="上海",
                        source_quote="上海",
                        confidence=0.9,
                        confirmation_status=status,
                        source_kind="audio",
                        media_id=owner + "audio",
                    )
                )
            db.add(Feedback(**scope, target=owner + "confirmed", action="corrected"))
            db.add(TagLink(**scope, tag_id=owner, source="ai", ref=owner + "confirmed"))


def snapshot(name):
    counts = dict(
        users=2,
        records=2,
        tags=2,
        record_tags=2,
        extracted_facts=6,
        feedback=2,
        record_media=4,
        alembic_version=1,
    )
    with psycopg.connect(dbname=name) as conn:
        rows = {}
        for table, count in counts.items():
            rows[table] = conn.execute(f"SELECT * FROM {table} ORDER BY 1").fetchall()
            if len(rows[table]) != count:
                raise RuntimeError(f"{name}: unexpected row count in {table}")
        return rows


def verify_access():
    from app.db import User
    from app.main import detail, download
    from fastapi import HTTPException
    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session

    engine = create_engine("postgresql+psycopg:///restored")
    try:
        with Session(engine) as db:
            for owner, other in (("a", "b"), ("b", "a")):
                user = db.get(User, owner)
                for handler, suffix in [
                    (detail, ""),
                    (download, "image"),
                    (download, "audio"),
                ]:
                    handler(owner + suffix, db, user)
                    try:
                        handler(other + suffix, db, user)
                    except HTTPException as exc:
                        if exc.status_code != 404:
                            raise
                    else:
                        raise RuntimeError("Cross-account access allowed")
    finally:
        engine.dispose()


def drill(root):
    os.environ.update(
        PGHOST=str(root),
        PGUSER="drill",
        PGPORT="5432",
        DATABASE_URL="postgresql+psycopg:///source",
        AI_PROVIDER="mock",
    )
    sys.path.insert(0, str(BACKEND))
    with psycopg.connect(dbname="postgres", autocommit=True) as conn:
        for name in ("source", "restored"):
            conn.execute("CREATE DATABASE " + name)
    subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"], cwd=BACKEND, check=True
    )
    seed()
    expected = snapshot("source")
    archive = root / "synthetic.dump"
    subprocess.run(["pg_dump", "-Fc", "-f", archive, "source"], check=True)
    subprocess.run(
        [
            "pg_restore",
            "--single-transaction",
            "--exit-on-error",
            "-d",
            "restored",
            archive,
        ],
        check=True,
    )
    for table, rows in snapshot("restored").items():
        if rows != expected[table]:
            raise RuntimeError(f"Restore mismatch: {table}")
        print(f"PASS {table}: {len(rows)} rows")
    verify_access()
    print("PASS both owners: 6 allowed, 6 cross-account requests denied")


def main():
    if (BACKEND.parent / ".env").exists():
        raise RuntimeError("Use a clean checkout without .env")
    for key in list(os.environ):
        if key.startswith("PG") or key in ("DATABASE_URL", "AI_PROVIDER"):
            del os.environ[key]
    root = Path(tempfile.mkdtemp(prefix="sg02-", dir="/tmp"))
    data = root / "data"
    ctl = ["pg_ctl", "-D", data, "-w"]
    try:
        subprocess.run(
            [
                "initdb",
                "-D",
                data,
                "-U",
                "drill",
                "--auth-local=trust",
                "--auth-host=reject",
                "--no-locale",
                "-E",
                "UTF8",
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        subprocess.run(
            [
                *ctl,
                "-l",
                root / "server.log",
                "-o",
                f"-c listen_addresses='' -k {root}",
                "start",
            ],
            check=True,
        )
        drill(root)
    finally:
        if (data / "postmaster.pid").exists():
            subprocess.run([*ctl, "-m", "fast", "stop"], check=True)
        shutil.rmtree(root)


if __name__ == "__main__":
    main()
