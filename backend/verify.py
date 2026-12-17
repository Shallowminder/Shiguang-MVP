"""Run migrations and acceptance tests in a freshly created temporary database."""

import argparse
import os
import subprocess
import sys
from pathlib import Path
from uuid import uuid4

from app.db import config, engine


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--quick", action="store_true", help="skip BGE-M3")
    parser.add_argument(
        "--live", action="store_true", help="also send synthetic data to DeepSeek"
    )
    args = parser.parse_args()
    name = "slowly_test_" + uuid4().hex
    url = engine.url.set(database=name).render_as_string(hide_password=False)
    model = "off" if args.quick else config.embedding_model
    env = dict(
        os.environ,
        DATABASE_URL=url,
        TEST_DATABASE_URL=url,
        TEST_EMBEDDING_MODEL=model,
        EMBEDDING_MODEL=model,
    )

    def run(*cmd):
        subprocess.run(
            [sys.executable, *cmd],
            env=env,
            cwd=Path(__file__).resolve().parent,
            check=True,
        )

    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as db:
        db.exec_driver_sql(f"CREATE DATABASE {name}")
        try:
            run("-m", "alembic", "upgrade", "head")
            run("-m", "alembic", "check")
            run("-m", "pytest", "-q", "--tb=short")
            if args.live:
                run("live_check.py", "--send-sample")
            run("-m", "alembic", "downgrade", "base")
        finally:
            db.exec_driver_sql(f"DROP DATABASE {name}")


if __name__ == "__main__":
    main()
