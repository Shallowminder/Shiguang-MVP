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


@pytest.fixture
def other(client):
    """A second account, for isolation checks."""
    name = client.credentials["name"] + "b"
    with TestClient(app, headers={"X-Journal": "1"}) as c:
        assert c.post("/register", json=dict(client.credentials, name=name)).is_success
        yield c
    with Session.begin() as db:
        db.execute(delete(User).where(User.name == name))
