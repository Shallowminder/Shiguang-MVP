import uuid

from app.db import Session, User
from app.main import app
from fastapi.testclient import TestClient
from sqlalchemy import delete
from .test_extraction import add


def test_draft_replay_and_account_switch(client):
    data = dict(content="昨天很开心", record_date="2026-02-03", draft_id="a" * 32)
    first = client.post("/records", json=data).json()
    assert client.post("/records", json=data).json()["id"] == first["id"]
    assert len(client.get("/records").json()) == 1
    assert client.post("/records", json=dict(data, content="误改")).status_code == 409
    assert (
        client.post(
            "/records", headers={"x-journal-owner": "another"}, json=data
        ).status_code
        == 401
    )
    assert client.get("/records").json()[0]["content"] == data["content"]


def test_archive_filter(client):
    a = add(client, "开心 100%", "2024-02-29")
    add(client, "开心 100分", "2024-02-28")
    add(client, "三月", "2024-03-01")
    query = dict(start="2024-02-01", end="2024-02-29", calendar=True)
    data = client.post("/archive", json=dict(query, day="2024-02-29")).json()
    assert data["days"] == {"2024-02-29": 1, "2024-02-28": 1}
    assert [i["id"] for i in data["items"]] == [a]
    assert client.post("/archive", json=dict(query, q="%")).json()["days"] == {
        "2024-02-29": 1
    }
    assert (
        client.post("/archive", json=dict(query, start="2024-03-01")).status_code == 422
    )
    assert client.post("/archive", json={"offset": -1}).status_code == 422


def test_archive_tags_batch(client):
    rids = [
        add(client, f"第{i}条 #雨天 #散步" if i < 3 else f"第{i}条")
        for i in range(20)
    ]
    assert len(set(rids)) == 20
    for rid in rids[:2]:
        d = client.get("/records/" + rid).json()
        r = d["record"]
        assert (
            client.put(
                "/records/" + rid,
                json={
                    "content": r["content"],
                    "record_date": r["record_date"],
                    "version": r["version"],
                    "marks": [{"kind": "topic", "name": "雨天", "source": "manual"}],
                },
            ).status_code
            == 200
        )
    marks = client.get("/records/" + rids[0]).json()["marks"]
    assert {"雨天", "散步"} <= {m["name"] for m in marks}
    assert {m["source"] for m in marks if m["name"] == "雨天"} == {
        "manual",
        "markdown",
    }
    batch = client.post("/archive/tags", json={"ids": rids}).json()["labels"]
    assert set(batch) == set(rids)
    for rid in rids:
        detail_names = list(dict.fromkeys(m["name"] for m in client.get("/records/" + rid).json()["marks"]))
        assert batch[rid] == detail_names
    assert set(batch[rids[0]]) == {"雨天", "散步"}
    assert all(batch[rid] == [] for rid in rids[10:])
    assert client.post("/archive/tags", json={"ids": []}).json() == {"labels": {}}
    assert (
        client.post(
            "/archive/tags", json={"ids": [f"{i:032x}" for i in range(31)]}
        ).status_code
        == 422
    )
    other = TestClient(app, headers={"X-Journal": "1"})
    name = "test_" + uuid.uuid4().hex
    assert (
        other.post("/register", json={"name": name, "password": "demo-password"}).status_code
        == 200
    )
    assert other.post("/archive/tags", json={"ids": rids}).json()["labels"] == {
        rid: [] for rid in rids
    }
    with Session.begin() as db:
        db.execute(delete(User).where(User.name == name))


def test_memory_history(client):
    def browse(**params):
        return client.post("/memories", json=params).json()["items"]

    rids = []
    for day in ["2026-10-01", "2026-10-02"]:
        rid = add(client, "我很开心。", day)
        rids.append(rid)
        f = browse(kind="emotion")[0]
        target = f"/records/{rid}/facts/{f['id']}"
        patch = dict(
            status="confirmed", content="一起读书 " + day, expected_status="pending"
        )
        assert client.patch(target, json=patch).status_code == 200
        assert client.patch(target, json=patch).status_code == 409
    assert not browse(kind="emotion")
    assert len(browse(status="corrected", q="读书")) == 2
    pair = browse(status="confirmed", kind="emotion", compare=True)
    assert [x["record_id"] for x in pair] == rids
    assert all(x["user_corrected"] and x["source_quote"] == "开心" for x in pair)
    assert client.post("/memories", json={"compare": True}).status_code == 422
    client.patch(target, json={"status": "rejected"})
    assert len(browse(status="rejected")) == 1
    assert len(browse(status="corrected")) == 1
    assert not browse(status="confirmed", q="读书", compare=True)
    client.patch(target, json={"status": "pending"})
    assert browse(kind="emotion")[0]["record_id"] == rid
    assert client.post("/records/" + rid + "/retry").is_success
    restored = browse(kind="emotion")
    assert len(restored) == 1 and restored[0]["id"] == f["id"]
    assert restored[0]["fact_content"] == "一起读书 2026-10-02"
    assert restored[0]["user_corrected"]
    client.delete("/records/" + rid)
    assert not browse(kind="emotion")


def test_browse_isolation(client):
    add(client, "我很开心。", "2024-02-29")
    name = client.credentials["name"] + "b"
    with TestClient(app, headers={"X-Journal": "1"}) as other:
        assert other.post(
            "/register", json=dict(client.credentials, name=name)
        ).is_success
        try:
            assert other.post("/memories", json={}).json()["items"] == []
            result = other.post(
                "/archive",
                json={"calendar": True, "start": "2024-02-01", "end": "2024-02-29"},
            ).json()
            assert not result["items"] and not result["days"]
        finally:
            with Session.begin() as db:
                db.execute(delete(User).where(User.name == name))


def test_paging_and_literal_search(client):
    from app.db import Record, Fact
    from sqlalchemy import select
    from datetime import date

    with Session.begin() as db:
        owner = db.scalar(
            select(User.id).where(User.name == client.credentials["name"])
        )
        for i in range(31):
            row = Record(
                content="记录_" + str(i),
                record_date=date(2026, 1, i + 1),
                user_id=owner,
            )
            db.add(row)
            db.flush()
            db.add(
                Fact(
                    record_id=row.id,
                    user_id=owner,
                    fact_type="topic",
                    fact_content=row.content,
                    source_quote=row.content,
                    provider="mock",
                    confidence=1,
                )
            )
    for endpoint, size in [("/archive", 30), ("/memories", 20)]:
        first = client.post(endpoint, json={"q": "_"}).json()
        second = client.post(endpoint, json={"q": "_", "offset": size}).json()
        assert first["more"] and not second["more"]
        assert len(first["items"]) == size
        assert len({r["id"] for r in first["items"] + second["items"]}) == 31
        assert not client.post(endpoint, json={"q": "%"}).json()["items"]
