"""Opt-in integration probe. Sends only a synthetic sample to DeepSeek."""

import os
import sys
from uuid import uuid4

if __name__ == "__main__":
    if "--send-sample" not in sys.argv or not os.getenv("TEST_DATABASE_URL"):
        sys.exit("Supply --send-sample and a dedicated migrated TEST_DATABASE_URL.")
    os.environ.update(
        DATABASE_URL=os.environ["TEST_DATABASE_URL"],
        AI_PROVIDER="deepseek",
        COOKIE_SECURE="false",
    )
    from app.db import Session, User, config
    from app.main import app
    from fastapi.testclient import TestClient
    from sqlalchemy import delete

    if not config.deepseek_api_key.get_secret_value():
        sys.exit("SKIPPED: missing DEEPSEEK_API_KEY")
    name = "probe_" + uuid4().hex
    content = "最近我开始对人工智能产生很大兴趣。我报名了编程课。"
    try:
        with TestClient(app, headers={"X-Journal": "1"}) as client:
            client.post(
                "/register", json={"name": name, "password": uuid4().hex}
            ).raise_for_status()
            record = (
                client.post(
                    "/records", json={"content": content, "record_date": "2026-11-16"}
                )
                .raise_for_status()
                .json()
            )
            result = client.get("/records/" + record["id"]).raise_for_status().json()
            if not result["facts"] or not all(
                f["source_quote"] in content for f in result["facts"]
            ):
                sys.exit("FAIL: extraction")
            print("PASS: local extraction and source validation")
            a = (
                client.post("/chat", json={"q": "我最早是什么时候开始对 AI 感兴趣的？"})
                .raise_for_status()
                .json()
            )
            if (
                not a["sources"]
                or a["sources"][0]["quote"] not in content
                or "2026-11-16" not in a["message"]
            ):
                sys.exit("FAIL: live retrieval and citation")
            print("PASS: live retrieval and citation")
    finally:
        with Session.begin() as db:
            db.execute(delete(User).where(User.name == name))
