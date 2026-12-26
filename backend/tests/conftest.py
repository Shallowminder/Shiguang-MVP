import os
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete

if not os.getenv("TEST_DATABASE_URL"):
    raise RuntimeError("Set TEST_DATABASE_URL to a migrated test database")
os.environ.update(
    EMBEDDING_MODEL=os.environ.get("TEST_EMBEDDING_MODEL", "off"),
    DATABASE_URL=os.environ["TEST_DATABASE_URL"],
    AI_PROVIDER="mock",
    COOKIE_SECURE="false",
    DEEPSEEK_API_KEY="",
)
from app.db import Session, User
from app.main import app


@pytest.fixture
def client():
    name = "test_" + uuid.uuid4().hex
    with TestClient(app, headers={"X-Journal": "1"}) as c:
        c.credentials = {"name": name, "password": "demo-password"}
        assert c.post("/register", json=c.credentials).status_code == 200
        yield c
    with Session.begin() as db:
        db.execute(delete(User).where(User.name == name))


def consent_scope(content, day, attachments=None, rid=None, version=None):
    """The exact outgoing scope, mirrored from the real request body."""
    return {
        "operation": "analyze",
        "content": content,
        "record_date": day,
        "attachments": attachments or [],
        **({"record_id": rid, "version": version} if rid else {}),
    }


@pytest.fixture
def granted(client):
    """Issue a real one-shot grant through the backend consent protocol."""
    def issue(scope):
        info = client.post("/consent/preview", json=scope)
        assert info.status_code == 200, info.text
        assert info.json()["required"]
        r = client.post("/consent", json={"descriptor": info.json()["descriptor"]})
        assert r.status_code == 200, r.text
        return {"X-External-Consent": r.json()["token"]}
    return issue
