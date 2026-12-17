import pytest
from app.db import Embedding, Session, config
from sqlalchemy import select

from .test_extraction import add


def test_keywords_dates_and_topics(client):
    rid = add(client)
    later = add(client, "我在学习人工智能。", "2026-12-16")
    hits = client.post(
        "/search", json={"q": "人工智能", "mode": "keyword", "end": "2026-12-01"}
    ).json()
    assert [r["id"] for r in hits["results"]] == [rid]
    assert client.get("/records/" + rid).json()["related"][0]["id"] == later
    assert (
        client.post(
            "/search", json={"q": "我最早是什么时候开始对 AI 感兴趣的？"}
        ).json()["results"][0]["id"]
        == rid
    )


@pytest.mark.skipif(config.embedding_model == "off", reason="requires local BGE-M3")
def test_bge_pgvector(client):
    add(client)
    add(client, "周末和朋友打了两小时网球，笑得停不下来。")
    target = add(client, "收到心仪大学的录取通知书，激动得一夜没睡。")
    with Session() as db:
        vector = db.scalar(
            select(Embedding.embedding).where(Embedding.record_id == target)
        )
        assert len(vector) == 1024
    query = "升学方面有什么好消息？"
    assert not client.post("/search", json={"q": query, "mode": "keyword"}).json()[
        "results"
    ]
    hits = client.post("/search", json={"q": query, "mode": "semantic"}).json()[
        "results"
    ]
    assert hits[0]["id"] == target and not hits[0]["keyword"]
    assert client.delete("/records/" + target).status_code == 200
    with Session() as db:
        assert db.scalar(select(Embedding).where(Embedding.record_id == target)) is None
