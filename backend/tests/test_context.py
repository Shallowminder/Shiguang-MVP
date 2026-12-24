from datetime import date, datetime

from app import processing
from app.db import Fact, Feedback, Record, Session, User
from sqlalchemy import select

from .test_extraction import add, text

CONTEXT = dict(
    place_name="  西湖  边 ",
    place_lat=30.25,
    place_lng=120.15,
    weather="rain",
    temperature=12.5,
    emotions=[{"name": "平静", "intensity": 3}, {"name": "期待"}, {"name": "平静"}],
    tags=["#拾光", "AI", "ai", "工作流"],
    occurred_at="2026-12-15T23:30:00+08:00",
    timezone="Asia/Shanghai",
)


def owner_id(client):
    with Session() as db:
        return db.scalar(select(User.id).where(User.name == client.credentials["name"]))


def test_context_is_persisted_normalized_and_replayed(client):
    data = dict(CONTEXT, content="雨夜散步。", record_date="2026-12-15", draft_id="b" * 32)
    row = client.post("/records", json=data).json()
    assert row["place_name"] == "西湖 边" and row["weather"] == "rain"
    assert row["emotions"] == [{"name": "平静", "intensity": 3}, {"name": "期待", "intensity": None}]
    assert row["tags"] == ["拾光", "AI", "工作流"]
    moment = datetime.fromisoformat("2026-12-15T15:30:00+00:00")
    assert datetime.fromisoformat(row["occurred_at"]) == moment
    assert client.post("/logout").is_success and client.post("/login", json=client.credentials).is_success
    stored = client.get("/records/" + row["id"]).json()["record"]
    assert stored["tags"] == row["tags"] and stored["temperature"] == 12.5
    assert datetime.fromisoformat(stored["occurred_at"]) == moment
    # Replay compares every field, not only text and date.
    assert client.post("/records", json=data).json()["id"] == row["id"]
    changed = dict(data, tags=["拾光"])
    assert client.post("/records", json=changed).status_code == 409
    assert client.post("/records", json=dict(data, weather="snow")).status_code == 409
    assert len(client.get("/records").json()) == 1
    # An old-format draft (text and date only) still replays.
    old = dict(content="旧草稿", record_date="2026-12-01", draft_id="c" * 32)
    first = client.post("/records", json=old).json()
    assert client.post("/records", json=old).json()["id"] == first["id"]


def test_context_validation(client):
    base = dict(content="一句话", record_date="2026-12-15")
    assert client.post("/records", json=base).json()["emotions"] == []
    for bad in (
        dict(weather="hail"),
        dict(place_lat=30),
        dict(emotions=[{"name": "累", "intensity": 6}]),
        dict(timezone="Mars/Base"),
        dict(occurred_at="2026-12-15T10:00:00"),
        dict(tags=["x" * 41]),
        # 2026-12-15 16:30 UTC is already 12-16 in Shanghai.
        dict(occurred_at="2026-12-15T16:30:00Z", timezone="Asia/Shanghai"),
    ):
        assert client.post("/records", json=dict(base, **bad)).status_code == 422, bad


def test_context_edit_keeps_memories_and_does_not_reprocess(client, monkeypatch):
    rid = add(client)
    url = "/records/" + rid
    detail = client.get(url).json()
    fact = detail["facts"][0]
    client.patch(url + "/facts/" + fact["id"], json={"status": "confirmed", "content": "跨领域"})
    calls = []
    monkeypatch.setattr(processing.ai, "extract", lambda *a: calls.append(a) or [])
    version = detail["record"]["version"]
    edited = client.put(
        url,
        json=dict(
            content=text, record_date="2026-11-16", version=version, tags=["学习"], weather="sunny"
        ),
    )
    assert edited.status_code == 200 and calls == []
    after = client.get(url).json()
    assert after["record"]["tags"] == ["学习"] and after["record"]["weather"] == "sunny"
    assert [f["id"] for f in after["facts"]] == [f["id"] for f in detail["facts"]]
    assert next(f for f in after["facts"] if f["id"] == fact["id"])["user_corrected"]
    assert after["record"]["version"] != version
    # Omitted fields stay; explicit null clears.
    v = after["record"]["version"]
    r = client.put(url, json=dict(content=text, record_date="2026-11-16", version=v, weather=None)).json()
    assert r["weather"] is None and r["tags"] == ["学习"]
    assert client.put(url, json=dict(content=text, record_date="2026-11-16", version=v)).status_code == 409


def test_context_edit_restarts_pending_processing(client):
    rid = add(client)
    with Session.begin() as db:
        db.get(Record, rid).processing_status = "pending"
    row = client.get("/records/" + rid).json()["record"]
    client.put(
        "/records/" + rid,
        json=dict(content=text, record_date="2026-11-16", version=row["version"], tags=["x"]),
    )
    assert client.get("/records/" + rid).json()["record"]["processing_status"] == "ready"


def test_text_edit_keeps_reviewed_facts_still_quoted(client):
    content = "最近在学习人工智能，也在读书。"
    rid = add(client, content)
    url = "/records/" + rid
    facts = {f["source_quote"]: f for f in client.get(url).json()["facts"]}
    keep, lose, restored = facts["人工智能"], facts["读书"], facts["学习"]
    client.patch(url + "/facts/" + keep["id"], json={"status": "confirmed", "content": "对 AI 好奇"})
    client.patch(url + "/facts/" + lose["id"], json={"status": "rejected"})
    client.patch(url + "/facts/" + restored["id"], json={"status": "pending"})
    version = client.get(url).json()["record"]["version"]
    client.put(url, json=dict(content="还在学习人工智能。", record_date="2026-11-16", version=version))
    after = {f["id"]: f for f in client.get(url).json()["facts"]}
    assert after[keep["id"]]["fact_content"] == "对 AI 好奇" and after[keep["id"]]["user_corrected"]
    assert lose["id"] not in after
    assert after[restored["id"]]["confirmation_status"] == "pending"


def test_no_time_or_preference_and_emotions_stay_users(client):
    sample = "今天用 Codex 和 Claude Code 搭建了一个自动开发工作流，对拾光项目进行了进一步开发。我很开心。"
    rid = add(client, sample)
    data = client.get("/records/" + rid).json()
    kinds = {f["fact_type"] for f in data["facts"]}
    assert "time" not in kinds and "preference" not in kinds
    assert "emotion" in kinds and data["record"]["emotions"] == []


def test_legacy_pending_time_and_preference_hidden_not_deleted(client):
    rid = add(client)
    owner = owner_id(client)
    with Session.begin() as db:
        for kind, quote in [("time", "最近"), ("preference", "对新事物充满好奇"), ("time", "以前")]:
            db.add(Fact(record_id=rid, user_id=owner, provider="mock", fact_type=kind,
                        fact_content=quote, source_quote=quote, confidence=0.5))
        db.flush()
        confirmed = db.scalar(select(Fact).where(Fact.record_id == rid, Fact.source_quote == "以前"))
        confirmed.confirmation_status = "confirmed"
        db.add(Feedback(user_id=owner, record_id=rid, target=confirmed.id, action="confirmed"))
    url = "/records/" + rid
    shown = {f["fact_type"] for f in client.get(url).json()["facts"] if f["confirmation_status"] == "pending"}
    assert not shown & {"time", "preference"}
    assert any(f["source_quote"] == "以前" for f in client.get(url).json()["facts"])
    assert not client.post("/memories", json={"kind": "time"}).json()["items"]
    client.post(url + "/retry")
    with Session() as db:
        assert db.scalar(select(Fact).where(Fact.record_id == rid, Fact.fact_type == "preference"))


def test_tags_rename_merge_remove_and_suggestions(client):
    a = client.post("/records", json=dict(content="甲", record_date="2026-12-01", tags=["AI", "学习"])).json()
    b = client.post("/records", json=dict(content="乙", record_date="2026-12-02", tags=["ai"], emotions=[{"name": "迷茫"}], place_name="图书馆")).json()
    tags = {t["name"]: t for t in client.get("/tags").json()}
    assert tags["AI"]["count"] == 2 and tags["学习"]["count"] == 1
    renamed = client.patch("/tags/" + tags["AI"]["id"], json={"name": "#人工智能"}).json()
    assert renamed["name"] == "人工智能"
    assert client.get("/records/" + b["id"]).json()["record"]["tags"] == ["人工智能"]
    merged = client.patch("/tags/" + tags["学习"]["id"], json={"name": "人工智能"}).json()
    assert merged["id"] == tags["AI"]["id"] and merged["count"] == 2
    assert client.get("/records/" + a["id"]).json()["record"]["tags"] == ["人工智能"]
    s = client.get("/suggestions").json()
    assert s["places"][0]["name"] == "图书馆" and s["emotions"][0]["name"] == "迷茫"
    assert {"平静", "感动"} <= {e["name"] for e in s["emotions"]}
    assert [t["name"] for t in client.get("/suggestions?q=人工").json()["tags"]] == ["人工智能"]
    assert client.delete("/tags/" + merged["id"]).is_success
    assert client.get("/records/" + a["id"]).json()["record"]["tags"] == []
    assert client.get("/tags").json() == []


def test_archive_combined_filters(client):
    def post(content, day, **kw):
        return client.post("/records", json=dict(content=content, record_date=day, **kw)).json()["id"]

    hit = post("雨天读书", "2026-12-03", tags=["读书"], weather="rain", emotions=[{"name": "平静"}], place_name="家")
    post("晴天读书", "2026-12-04", tags=["读书"], weather="sunny", emotions=[{"name": "平静"}], place_name="家")
    post("雨天跑步", "2026-12-05", tags=["运动"], weather="rain", place_name="公园")
    query = dict(tags=["读书"], weather="rain", emotions=["平静"], place="家", q="读书", start="2026-12-01", end="2026-12-31")
    assert [r["id"] for r in client.post("/archive", json=query).json()["items"]] == [hit]
    assert len(client.post("/archive", json={"weather": "rain"}).json()["items"]) == 2
    assert client.post("/archive", json={"weather": "hail"}).status_code == 422


def test_context_isolation(client, other):
    client.post("/records", json=dict(content="甲", record_date="2026-12-01", tags=["秘密"], place_name="私宅", emotions=[{"name": "孤独"}]))
    tag = client.get("/tags").json()[0]
    assert other.get("/tags").json() == []
    s = other.get("/suggestions").json()
    assert not s["tags"] and not s["places"] and all(e["count"] == 0 for e in s["emotions"])
    assert other.patch("/tags/" + tag["id"], json={"name": "x"}).status_code == 404
    assert other.delete("/tags/" + tag["id"]).status_code == 404
    other.post("/records", json=dict(content="乙", record_date="2026-12-01", tags=["秘密"]))
    assert other.get("/tags").json()[0]["id"] != tag["id"]
    assert not other.post("/archive", json={"tags": ["秘密"], "place": "私宅"}).json()["items"]


def test_recent_uses_the_askers_time_zone(client, monkeypatch):
    from datetime import datetime, timezone

    from app import search

    # 2026-12-31 20:00 UTC is already 2027-01-01 in Shanghai, still 12-31 in LA.
    monkeypatch.setattr(search, "now", lambda: datetime(2026, 12, 31, 20, tzinfo=timezone.utc))
    rid = add(client, "最近学习人工智能。", "2026-12-02")
    assert date(2027, 1, 1).toordinal() - 29 > date(2026, 12, 2).toordinal()
    q = {"q": "最近人工智能", "mode": "keyword"}
    assert not client.post("/search", json=q).json()["results"]
    la = client.post("/search", json=dict(q, timezone="America/Los_Angeles")).json()
    assert [r["id"] for r in la["results"]] == [rid]
    assert client.post("/search", json=dict(q, timezone="Nowhere")).status_code == 422


def test_deleted_record_is_not_revived_by_draft_replay(client):
    data = dict(content="写完又删掉的一句。", record_date="2026-12-15", draft_id="d" * 32)
    row = client.post("/records", json=data).json()
    assert client.delete("/records/" + row["id"]).is_success
    assert client.post("/records", json=data).status_code == 410
    assert client.get("/records").json() == []


def test_place_keeps_its_coordinates_when_reused_without_them(client):
    here = dict(place_name="滨江步道", place_lat=30.2, place_lng=120.2)
    base = dict(record_date="2026-12-15")
    client.post("/records", json=dict(base, content="第一次来。", **here))
    client.post("/records", json=dict(base, content="又来了。", place_name="滨江步道"))
    place = client.get("/suggestions").json()["places"][0]
    assert place["count"] == 2 and (place["lat"], place["lng"]) == (30.2, 120.2)
