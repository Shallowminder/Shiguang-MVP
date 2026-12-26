import base64
import io
import uuid
import wave
from types import SimpleNamespace

from PIL import Image
from fastapi.testclient import TestClient
from sqlalchemy import delete

from app import ai, media
from app.db import Session, User, config, Record
from app.main import app
from app.tags import hashtags


def file(kind):
    buf = io.BytesIO()
    if kind == "image":
        Image.new("RGB", (12, 16), "navy").save(buf, "PNG")
    else:
        with wave.open(buf, "wb") as f:
            f.setparams((1, 2, 8000, 0, "NONE", ""))
            f.writeframes(bytes(16000))
    return dict(
        id=uuid.uuid4().hex, kind=kind, data=base64.b64encode(buf.getvalue()).decode()
    )


def create(c, content="今天读书很开心", headers=None, **kw):
    r = c.post("/records", json=dict(content=content, record_date="2026-10-14", **kw), headers=headers)
    assert r.status_code == 200, r.text
    return "/records/" + r.json()["id"]


def test_markdown_tags():
    text = "# 今天\n### 标题\n今天 #上海 #AI2026 #42 #读书-笔记 #成长\n```js\n#假标签\n```\n`#行内` [链接](https://example.org/#地址) \\#忽略\n\n    #缩进"
    assert set(hashtags(text).values()) == {"上海", "AI2026", "42", "读书-笔记", "成长"}


def test_dimensions(client):
    marks = [
        dict(kind=k, name=v, note="同学" if k == "person" else "")
        for k, v in zip(
            [
                "time",
                "location",
                "person",
                "emotion",
                "emotion",
                "activity",
                "weather",
                "topic",
                "custom",
            ],
            ["秋天", "上海", "小李", "开心", "期待", "阅读", "晴", "阅读", "灵感"],
        )
    ]
    data = dict(
        content="## 上海\n #上海 #阅读",
        record_date="2026-10-14",
        marks=marks,
        event_start="2026-10-01T12:00",
        event_end="2026-10-02T15:00",
    )
    assert client.post("/records", json=data).status_code == 409
    assert not client.get("/tags").json()
    r = client.post(
        "/records", json=dict(data, body_choices={"阅读": "activity"})
    ).json()
    url = "/records/" + r["id"]
    info = client.get(url).json()
    assert (
        r["event_start"][:10] != r["created_at"][:10]
        and r["event_end"][:10] == "2026-10-02"
    )
    assert client.post(
        "/archive", json=dict(event_dates=True, start="2026-10-02", end="2026-10-03")
    ).json()["items"]
    assert not client.post(
        "/archive", json=dict(event_dates=True, start="2026-10-03")
    ).json()["items"]
    assert len(info["marks"]) == 11
    city = [m for m in info["marks"] if m["name"] == "上海"]
    assert len({m["id"] for m in city}) == 1 and {m["source"] for m in city} == {
        "module",
        "markdown",
    }
    assert next(m for m in info["marks"] if m["kind"] == "person")["note"] == "同学"
    tags = client.get("/tags").json()
    assert len(tags) == 9 and all(t["uses"] == 1 and t["recent"] for t in tags)
    assert (
        len(
            client.post("/archive", json={"tag_ids": [t["id"] for t in tags]}).json()[
                "items"
            ]
        )
        == 1
    )
    assert (
        client.post(
            "/records", json=dict(data, event_end="2020-01-01T00:00")
        ).status_code
        == 422
    )


def test_library(client):
    url = create(client, "#甲 #乙")
    a, b = client.get("/tags").json()
    tid = "/tags/" + a["id"]
    assert client.patch(tid, json=dict(name="甲地", kind="location")).is_success
    assert client.post(tid + "/merge/" + b["id"]).is_success
    assert len(client.get("/tags").json()) == 1
    doc = client.get(url).json()
    assert doc["record"]["content"] == "#甲 #乙" and {
        m["id"] for m in doc["marks"]
    } == {b["id"]}
    assert client.delete("/tags/" + b["id"]).is_success
    assert client.put(url, json=doc["record"]).is_success
    assert not client.get(url).json()["marks"]


def test_review_links(client):
    url = create(
        client, "今天读书很开心 #开心", marks=[dict(name="开心", kind="emotion")]
    )
    doc = client.get(url).json()
    assert all(m["source"] != "ai" for m in doc["marks"])
    items = [
        dict(id=f["id"], status="confirmed", expected_content=f["fact_content"])
        for f in doc["facts"]
    ]
    assert (
        client.post(
            url + "/confirm", json=items + [dict(id="bad", status="confirmed")]
        ).status_code
        == 404
    )
    assert not any(m["source"] == "ai" for m in client.get(url).json()["marks"])
    assert client.post(url + "/confirm", json=items).is_success
    marks = client.get(url).json()["marks"]
    assert len([m for m in marks if m["name"] == "开心"]) == 3
    fid = next(f["id"] for f in doc["facts"] if f["source_quote"] == "开心")
    path = url + "/facts/" + fid
    assert client.patch(path, json=dict(content="平静", status="confirmed")).is_success
    assert any(m["name"] == "平静" for m in client.get(url).json()["marks"])
    for status in ["rejected", "ignored"]:
        assert client.patch(path, json=dict(status=status)).is_success
        assert not any(m["ref"] == fid for m in client.get(url).json()["marks"])
    assert client.get(url).json()["record"]["content"] == doc["record"]["content"]


def test_media_isolation_and_transcript(client, monkeypatch):
    monkeypatch.setattr(config, "media_base_url", "")
    pic, audio = file("image"), file("audio")
    url = create(
        client, "", attachments=[dict(pic, analyze=True), dict(audio, analyze=True)]
    )
    info = client.get(url).json()
    assert {a["status"] for a in info["attachments"]} == {"unsupported"}
    for a in (audio, pic):
        assert client.get("/media/" + a["id"]).content == base64.b64decode(a["data"])
        assert (
            len(
                client.post("/archive", json={"record_type": a["kind"]}).json()["items"]
            )
            == 1
        )
    tag = client.post("/tags", json=dict(kind="person", name="某人")).json()
    with TestClient(app, headers={"X-Journal": "1"}) as other:
        name = "test_" + uuid.uuid4().hex
        other.post("/register", json=dict(name=name, password="only-test-pass"))
        try:
            assert other.get("/media/" + audio["id"]).status_code == 404
            assert other.delete("/tags/" + tag["id"]).status_code == 404
            assert other.get("/tags").json() == []
            assert (
                other.post("/archive", json={"tag_ids": [tag["id"]]}).json()["items"]
                == []
            )
        finally:
            with Session.begin() as db:
                db.execute(delete(User).where(User.name == name))
    for word in ("开心", "失落"):
        result = client.put(
            url,
            json=dict(
                info["record"],
                attachments=[
                    dict(kind="audio", id=audio["id"], transcript=word, analyze=True)
                ],
            ),
        )
        assert result.is_success, result.text
        info = client.get(url).json()
        assert info["attachments"][0]["transcript"] == word
        fact = info["facts"][0]
        assert (
            fact["source_kind"] == "audio"
            and fact["media_id"] == audio["id"]
            and fact["source_quote"] == word
        )
        assert client.patch(
            url + "/facts/" + fact["id"], json={"status": "confirmed"}
        ).is_success
        assert client.get("/media/" + audio["id"]).content == base64.b64decode(
            audio["data"]
        )
    assert client.get("/media/" + pic["id"]).status_code == 404
    assert client.delete(url).is_success
    assert client.get("/media/" + audio["id"]).status_code == 404


def test_media_failure_retry(client, monkeypatch, granted):
    from tests.conftest import consent_scope
    from pydantic import SecretStr
    pic, audio = file("image"), file("audio")
    monkeypatch.setattr(config, "ai_provider", "deepseek")
    monkeypatch.setattr(config, "deepseek_api_key", SecretStr("test-only"))
    monkeypatch.setattr(ai, "provider", lambda grant=None, purpose="analyze": ai.Mock())
    monkeypatch.setattr(config, "media_base_url", "http://localhost:10000/v1")
    monkeypatch.setattr(config, "vision_model", "test")
    monkeypatch.setattr(config, "transcription_model", "test")

    def unavailable(**kwargs):
        raise RuntimeError("test")

    monkeypatch.setattr(media, "OpenAI", unavailable)
    atts = [dict(x, analyze=True) for x in [pic, audio]]
    url = create(client, headers=granted(consent_scope("今天读书很开心", "2026-10-14", atts)), attachments=atts)
    doc = client.get(url).json()
    assert all(a["status"] == "failed" for a in doc["attachments"])
    assert doc["record"]["content"] == "今天读书很开心"

    class Fixture:
        def __init__(self, **kwargs):
            self.audio = SimpleNamespace(
                transcriptions=SimpleNamespace(
                    create=lambda **kw: SimpleNamespace(text="学习")
                )
            )
            self.chat = SimpleNamespace(completions=SimpleNamespace(create=self.vision))

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def vision(self, **kwargs):
            assert kwargs["messages"][1]["content"][0]["image_url"]["url"].startswith(
                "data:image/jpeg;base64,"
            )
            result = media.Observation(
                description="公园",
                facts=[
                    ai.Candidate(
                        fact_type=k, fact_content=w, source_quote=w, confidence=0.6
                    )
                    for k, w in [
                        ("location", "公园"),
                        ("person", "公园"),
                        ("weather", "晴天"),
                    ]
                ],
            )
            return SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(content=result.model_dump_json())
                    )
                ]
            )

    monkeypatch.setattr(media, "OpenAI", Fixture)
    assert client.post(url + "/retry", headers=granted({"operation": "reprocess", "record_id": url.rsplit("/", 1)[1]})).is_success
    doc = client.get(url).json()
    assert {a["status"] for a in doc["attachments"]} == {"ready"}
    assert sorted(
        (f["source_kind"], f["source_quote"]) for f in doc["facts"] if f["media_id"]
    ) == [("audio", "学习"), ("image", "公园")]
    assert all(f["confirmation_status"] == "pending" for f in doc["facts"])
    assert not doc["marks"]


def test_invalid_media_rollback(client):
    bad = dict(file("image"), data=base64.b64encode(b"invalid").decode())
    assert (
        client.post(
            "/records",
            json=dict(content="#不应提交", record_date="2026-01-01", attachments=[bad]),
        ).status_code
        == 422
    )
    assert not client.get("/records").json() and not client.get("/tags").json()


def test_legacy_record(client):
    owner = client.get("/me").json()["id"]
    from datetime import date

    with Session.begin() as db:
        row = Record(
            content="原记录 *星号*", record_date=date(2024, 1, 1), user_id=owner
        )
        db.add(row)
        db.flush()
        path = "/records/" + row.id
    old = client.get(path).json()["record"]
    assert not old["markdown"]
    assert client.put(path, json=dict(old, content="**新内容** #新版")).is_success
    assert client.get(path).json()["marks"][0]["name"] == "新版"


def test_recategorize_and_retry(client):
    url = create(client, "今天去读书。")
    f = next(f for f in client.get(url).json()["facts"] if f["source_quote"] == "读书")
    assert client.patch(
        url + "/facts/" + f["id"],
        json=dict(status="confirmed", kind="activity", content="阅读"),
    ).is_success
    assert client.post(url + "/retry").is_success
    doc = client.get(url).json()
    assert [x["id"] for x in doc["facts"] if x["source_quote"] == "读书"] == [f["id"]]
    assert doc["marks"][0]["kind"] == "activity" and doc["marks"][0]["ref"] == f["id"]


def test_media_replay(client):
    audio = file("audio")
    data = dict(
        draft_id=uuid.uuid4().hex,
        record_date="2025-08-01",
        content="",
        attachments=[audio],
    )
    first = client.post("/records", json=data).json()
    assert client.post("/records", json=data).json()["id"] == first["id"]
    data["attachments"][0]["transcript"] = "另一份转写"
    assert client.post("/records", json=data).status_code == 409
    assert (
        client.get("/records/" + first["id"]).json()["attachments"][0]["transcript"]
        == ""
    )
