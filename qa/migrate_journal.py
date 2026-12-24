"""Verify a populated legacy schema without touching the configured journal."""

import os
import subprocess
import sys
import uuid
from pathlib import Path
from sqlalchemy import create_engine

backend = Path(__file__).resolve().parents[1] / "backend"
sys.path.insert(0, str(backend))
from app.db import engine


def run():
    name = "slowly_test_" + uuid.uuid4().hex
    url = engine.url.set(database=name)
    test = create_engine(url)
    env = dict(os.environ, DATABASE_URL=url.render_as_string(hide_password=False))

    def migrate(*args):
        subprocess.run(
            [sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True
        )

    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as admin:
        admin.exec_driver_sql("CREATE DATABASE " + name)
        try:
            migrate("upgrade", "814559f4d8b9")
            with test.begin() as db:
                db.exec_driver_sql(
                    "INSERT INTO users (name,password_hash,id,created_at) VALUES ('test','unused','u',now())"
                )
                db.exec_driver_sql("""INSERT INTO records (content,user_id,updated_at,record_date,processing_status,version,id,created_at)
                    VALUES ('#旧记录，上海','u',now(),current_date,'ready','v','r',now())""")
                for status in ["confirmed", "pending", "rejected"]:
                    db.exec_driver_sql(
                        """INSERT INTO extracted_facts
                        (id,user_id,record_id,provider,created_at,confirmation_status,fact_type,source_quote,fact_content,confidence)
                        VALUES (%s,'u','r','mock',now(),%s,'location','上海','上海',0.5)""",
                        (status, status),
                    )
            migrate("upgrade", "head")
            migrate("check")
            with test.connect() as db:
                assert db.exec_driver_sql(
                    "SELECT content,markdown FROM records"
                ).one() == ("#旧记录，上海", None)
                assert db.exec_driver_sql(
                    "SELECT name,kind,ref FROM tags JOIN record_tags ON tag_id=tags.id"
                ).one() == ("上海", "location", "confirmed")
            migrate("downgrade", "814559f4d8b9")
            with test.connect() as db:
                assert (
                    db.exec_driver_sql("SELECT content FROM records").scalar()
                    == "#旧记录，上海"
                )
                assert (
                    db.exec_driver_sql("SELECT count(*) FROM extracted_facts").scalar()
                    == 3
                )
            print("PASS old rows, confirmed-only index, downgrade")
        finally:
            test.dispose()
            admin.exec_driver_sql("DROP DATABASE " + name)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions required")
    run()
