"""SG-07 round 2 regressions: real backend consent protocol + simulated services.

No real external model, no paid call, no private data. The simulated provider is
an httpx2 MockTransport standing in for DeepSeek; authorization is exercised
through the actual preview/issue/consume endpoints and the actual request paths.
"""

import base64
import io
import json

import httpx2 as http
from PIL import Image
from pydantic import SecretStr

from app import ai, consent
from app.db import config
from conftest import consent_scope

TEXT = "最近我开始对人工智能产生很大兴趣。今天读书很开心。"
DAY = "2026-11-18"


def png(color):
    buf = io.BytesIO()
    Image.new("RGB", (12, 16), color).save(buf, "PNG")
    return base64.b64encode(buf.getvalue()).decode()


IMAGE_A, IMAGE_B = png("navy"), png("green")


def preview(client, scope):
    r = client.post("/consent/preview", json=scope)
    assert r.status_code == 200, r.text
    return r.json()


def token_for(client, scope):
    info = preview(client, scope)
    assert info["required"]
    r = client.post("/consent", json={"descriptor": info["descriptor"]})
    assert r.status_code == 200, r.text
    return r.json()["token"]


def deepseek_transport(seen):
    def handle(req):
        seen.append(req)
        body = json.loads(req.content)
        result = json.dumps(
            {
                "facts": [
                    {
                        "fact_type": "topic",
                        "fact_content": "人工智能",
                        "source_quote": "人工智能",
                        "confidence": 0.9,
                    }
                ]
            }
        )
        return http.Response(
            200,
            json={
                "id": "synthetic",
                "created": 0,
                "model": body["model"],
                "object": "chat.completion",
                "choices": [
                    {
                        "index": 0,
                        "finish_reason": "stop",
                        "message": {"role": "assistant", "content": result},
                    }
                ],
            },
        )
    return http.Client(transport=http.MockTransport(handle))


def enable_real(client, monkeypatch):
    monkeypatch.setattr(config, "ai_provider", "deepseek")
    monkeypatch.setattr(config, "deepseek_api_key", SecretStr("test-only"))


# --- P0-1: scope completeness -------------------------------------------------

def test_content_date_version_and_attachment_binding(client, monkeypatch):
    enable_real(client, monkeypatch)
    seen = []

    def spy(grant=None, purpose="analyze"):
        seen.append(grant)
        return ai.Mock()

    monkeypatch.setattr(ai, "provider", spy)
    atts = [
        {
            "id": "a" * 32,
            "kind": "image",
            "data": IMAGE_A,
            "transcript": "",
            "analyze": True,
        }
    ]
    scope = consent_scope(TEXT, DAY, atts)
    token = token_for(client, scope)

    # The exact same scope consumes the grant once.
    r = client.post(
        "/records",
        json=dict(content=TEXT, record_date=DAY, attachments=atts),
        headers={"X-External-Consent": token},
    )
    assert r.status_code == 200 and seen and consent.allows(seen[-1], "analyze")
    rid = r.json()["id"]

    # Any change of content / date / attachment bytes / purposes invalidates it.
    changed = [
        dict(content=TEXT + "改动", record_date=DAY, attachments=atts),
        dict(content=TEXT, record_date="2026-11-19", attachments=atts),
        dict(content=TEXT, record_date=DAY, attachments=[dict(atts[0], data=IMAGE_B)]),
        dict(content=TEXT, record_date=DAY, attachments=[dict(atts[0], analyze=False)]),
    ]
    for body in changed:
        t = token_for(client, scope)
        before = len(seen)
        assert client.post("/records", json=body, headers={"X-External-Consent": t}).status_code == 200
        assert len(seen) > before and seen[-1] is None

    # Record version is part of the edit scope: a stale version cannot reuse it.
    doc = client.get("/records/" + rid).json()
    edit_scope = consent_scope(TEXT, DAY, atts, rid=rid, version=doc["record"]["version"])
    t = token_for(client, edit_scope)
    body = dict(content=TEXT, record_date=DAY, version=doc["record"]["version"], attachments=[])
    assert client.put("/records/" + rid, json=body, headers={"X-External-Consent": t}).status_code == 200
    assert consent.allows(seen[-1], "analyze")
    t2 = token_for(client, edit_scope)
    assert client.put(
        "/records/" + rid,
        json=dict(body, version="stale-version"),
        headers={"X-External-Consent": t2},
    ).status_code == 409


def test_recipient_history_and_account_binding(client, monkeypatch):
    enable_real(client, monkeypatch)
    scope = {"operation": "answer", "q": "人工智能"}
    info = preview(client, scope)
    assert info["purposes"] == ["answer"]
    token = token_for(client, scope)

    # A different receiving service invalidates the confirmation.
    monkeypatch.setattr(config, "media_base_url", "http://localhost:10000/v1")
    seen = []
    monkeypatch.setattr(ai, "provider", lambda grant=None, purpose="analyze": (seen.append(grant), ai.Mock())[1])
    assert client.post("/chat", json={"q": "人工智能"}, headers={"X-External-Consent": token}).status_code == 200
    assert seen and seen[-1] is None
    monkeypatch.setattr(config, "media_base_url", "")

    # History scope changes when retrieved records change.
    t = token_for(client, scope)
    r = client.post("/records", json={"content": TEXT, "record_date": DAY})
    assert r.status_code == 200
    info2 = preview(client, scope)
    assert info2["descriptor"] != info["descriptor"]
    assert client.post("/chat", json={"q": "人工智能"}, headers={"X-External-Consent": t}).status_code == 200
    assert seen[-1] is None

    # A forged descriptor cannot mint a grant, and grants stay short-lived.
    assert client.post("/consent", json={"descriptor": "0" * 32}).status_code == 409
    assert consent.preview_of("someone-else", info["descriptor"]) is None
    assert consent._TTL <= 300


# --- P0-2: outbound transparency --------------------------------------------

def test_preview_shows_actual_content_attachments_and_memories(client, monkeypatch):
    long_text = TEXT + "合成扩展内容。" * 60
    rid = client.post("/records", json={"content": long_text, "record_date": DAY}).json()["id"]
    facts = client.get("/records/" + rid).json()["facts"]
    assert facts
    assert client.patch(
        f"/records/{rid}/facts/{facts[0]['id']}",
        json={"status": "confirmed", "content": "已确认的合成记忆"},
    ).status_code == 200
    enable_real(client, monkeypatch)
    monkeypatch.setattr(config, "vision_model", "synthetic-vision")
    info = preview(client, {"operation": "answer", "q": "人工智能"})
    d = info["display"]
    assert d["content"] == "" and d["question"] == "人工智能"
    assert d["text_service"] == "deepseek / deepseek-flash"
    assert "synthetic-vision" in d["media_service"]
    assert d["purposes"] == ["依据历史片段生成回答"]
    assert len(d["history"]) >= 1 and d["history"][0]["quote"]
    assert any(f["content"] == "已确认的合成记忆" for h in d["history"] for f in h["facts"])

    att = {"id": "b" * 32, "kind": "image", "data": IMAGE_A, "transcript": "", "analyze": True}
    a = preview(client, consent_scope(long_text, DAY, [att]))
    assert a["display"]["content"] == long_text and len(a["display"]["content"]) > 400
    assert a["display"]["attachments"][0]["digest"] and a["display"]["attachments"][0]["recognize"]
    assert "图片识别" in a["display"]["purposes"]
    assert "deepseek" in a["display"]["text_service"]
    assert "api_key" not in json.dumps(a) and "密钥" not in json.dumps(a)


# --- P1-3: local degradation after cancel -------------------------------------

def test_cancel_labels_local_results_and_keeps_citations(client, monkeypatch):
    rid = client.post("/records", json={"content": TEXT, "record_date": DAY}).json()["id"]
    baseline = client.post("/chat", json={"q": "人工智能"}).json()
    assert baseline["provider"] == "mock" and len(baseline["sources"]) >= 1
    enable_real(client, monkeypatch)
    seen = []
    with deepseek_transport(seen) as transport:
        monkeypatch.setattr(
            ai, "provider",
            lambda grant=None, purpose="analyze": (
                ai.DeepSeek(transport) if consent.allows(grant, purpose) else ai.Mock()
            ),
        )
        # Cancel: no grant attached, no external call, same local citations.
        a = client.post("/chat", json={"q": "人工智能"}).json()
        assert not seen and a["provider"] == "local"
        assert len(a["sources"]) == len(baseline["sources"])
        assert a["sources"][0]["id"] == rid
        r = client.post("/records", json={"content": "今天读书很开心。", "record_date": DAY})
        assert r.status_code == 200 and not seen
        cancelled = client.get("/records/" + r.json()["id"]).json()
        assert cancelled["record"]["content"] == "今天读书很开心。"
        assert cancelled["facts"] and all(f["provider"] == "local" for f in cancelled["facts"])
        # Confirm: the simulated service is actually reached and labelled.
        t = token_for(client, consent_scope(TEXT, DAY))
        r2 = client.post(
            "/records",
            json={"content": TEXT, "record_date": DAY},
            headers={"X-External-Consent": t},
        )
        assert r2.status_code == 200 and len(seen) == 1
        granted = client.get("/records/" + r2.json()["id"]).json()
        assert granted["facts"] and all(f["provider"] == "deepseek" for f in granted["facts"])


def test_unused_grant_can_be_revoked_and_expires(client, monkeypatch):
    enable_real(client, monkeypatch)
    token = token_for(client, consent_scope(TEXT, DAY))
    assert client.post("/consent/revoke", json={"token": token}).status_code == 200
    seen = []
    monkeypatch.setattr(ai, "provider", lambda grant=None, purpose="analyze": (seen.append(grant), ai.Mock())[1])
    assert client.post(
        "/records",
        json={"content": TEXT, "record_date": DAY},
        headers={"X-External-Consent": token},
    ).status_code == 200
    assert seen and seen[-1] is None
    # Grants are short-lived and never reusable.
    assert consent._TTL <= 300
    assert consent.preview_of("another-account", consent.fingerprint("deepseek", "analyze", [])) is None
