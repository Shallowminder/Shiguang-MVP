from app import processing
from app.db import Embedding, Fact, Feedback, Session, User, config
from app.main import app
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from .test_extraction import add, text


def test_isolation(client):
    rid = add(client)
    url = "/records/" + rid
    fact = client.get(url).json()["facts"][0]
    with TestClient(app, headers={"X-Journal": "1"}) as other:
        name = client.credentials["name"] + "b"
        assert (
            other.post(
                "/register", json=dict(client.credentials, name=name)
            ).status_code
            == 200
        )
        assert other.get(url).status_code == 404
        assert other.get("/records").json() == []
        assert (
            other.put(
                url, json=dict(content=text, record_date="2026-01-01")
            ).status_code
            == 404
        )
        assert other.post(url + "/retry").status_code == 404
        assert (
            other.patch(
                url + "/facts/" + fact["id"], json={"status": "confirmed"}
            ).status_code
            == 404
        )
        assert other.delete(url).status_code == 404
        assert other.post("/search", json={"q": "人工智能"}).json()["results"] == []
        assert other.post("/chat", json={"q": "人工智能"}).json()["sources"] == []
        assert (
            other.post(
                "/feedback",
                json=dict(record_id=rid, answer_id="0" * 32, action="helpful"),
            ).status_code
            == 404
        )
        with Session.begin() as db:
            db.execute(delete(User).where(User.name == name))
    assert client.get(url).json()["record"]["content"] == text


def test_validation_and_auth(client):
    assert (
        client.post(
            "/records", json={"content": "   ", "record_date": "2026-01-01"}
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/login", json=dict(client.credentials, password="wrong-password")
        ).status_code
        == 401
    )
    with TestClient(app) as guest:
        assert guest.post("/register", json=client.credentials).status_code == 403
    with Session() as db:
        user = db.scalar(select(User).where(User.name == client.credentials["name"]))
        assert user.password_hash.startswith("$argon2id$")


def test_edit_and_cleanup(client):
    rid = add(client)
    url = "/records/" + rid
    result = client.get(url).json()
    fact = result["facts"][0]
    client.patch(
        url + "/facts/" + fact["id"],
        json={"status": "confirmed", "content": "另一个关键词"},
    )
    assert client.post("/search", json={"q": "另一个关键词", "mode": "keyword"}).json()[
        "results"
    ]
    old = result["record"]
    client.put(
        url,
        json=dict(content="打网球", record_date="2026-12-01", version=old["version"]),
    )
    processing.process(old["user_id"], rid, old["version"])
    assert all(f["source_quote"] in "打网球" for f in client.get(url).json()["facts"])
    assert not client.post(
        "/search", json={"q": "另一个关键词", "mode": "keyword"}
    ).json()["results"]
    client.delete(url)
    with Session() as db:
        for model in (Fact, Embedding, Feedback):
            assert db.scalar(select(model).where(model.record_id == rid)) is None


def test_vector_failure(client, monkeypatch):
    def fail(*args):
        raise OSError()

    monkeypatch.setattr(config, "embedding_model", "unavailable")
    monkeypatch.setattr(processing.vectors, "encode", fail)
    rid = add(client)
    assert (
        client.get("/records/" + rid).json()["record"]["processing_status"] == "partial"
    )
    assert (
        client.post("/search", json={"q": "人工智能"}).json()["results"][0]["id"] == rid
    )
    assert (
        client.post("/search", json={"q": "人工智能", "mode": "semantic"}).status_code
        == 503
    )
