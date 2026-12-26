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
from tests.conftest import consent_scope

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
    # Each independent scenario uses a fresh, never-saved attachment id; the
    # preview and its own submission keep that same id.
    variants = [
        lambda a: dict(content=TEXT + "改动", record_date=DAY, attachments=a),
        lambda a: dict(content=TEXT, record_date="2026-11-19", attachments=a),
        lambda a: dict(content=TEXT, record_date=DAY, attachments=[dict(a[0], data=IMAGE_B)]),
        lambda a: dict(content=TEXT, record_date=DAY, attachments=[dict(a[0], analyze=False)]),
    ]
    for i, make in enumerate(variants):
        fresh = [dict(atts[0], id=format(0xA0 + i, "032x"))]
        t = token_for(client, consent_scope(TEXT, DAY, fresh))
        before = len(seen)
        assert client.post(
            "/records", json=make(fresh), headers={"X-External-Consent": t}
        ).status_code == 200
        assert len(seen) > before and seen[-1] is None

    # Record version is part of the edit scope: preview must match the real PUT.
    doc = client.get("/records/" + rid).json()
    version = doc["record"]["version"]
    edited = TEXT + "编辑后的正文更新。"
    edit_scope = consent_scope(edited, DAY, [], rid=rid, version=version)
    t = token_for(client, edit_scope)
    body = dict(content=edited, record_date=DAY, version=version, attachments=[])
    assert client.put("/records/" + rid, json=body, headers={"X-External-Consent": t}).status_code == 200
    assert consent.allows(seen[-1], "analyze")
    assert client.get("/records/" + rid).json()["record"]["content"] == edited
    t2 = token_for(client, edit_scope)
    assert client.put(
        "/records/" + rid,
        json=dict(body, version="stale-version"),
        headers={"X-External-Consent": t2},
    ).status_code == 409


def test_recipient_history_and_account_binding(client, monkeypatch):
    # A matching synthetic record so the target answerer logic is actually reached.
    assert client.post("/records", json={"content": TEXT, "record_date": DAY}).status_code == 200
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
    assert consent.take_preview("someone-else", info["descriptor"]) is None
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
    assert consent.take_preview("another-account", consent.fingerprint("deepseek", "analyze", [])) is None


# --- Round 3: one-shot preview lifecycle --------------------------------------

def test_one_preview_issues_exactly_one_token(client, monkeypatch):
    enable_real(client, monkeypatch)
    info = preview(client, consent_scope(TEXT, DAY))
    d = info["descriptor"]
    # An identical descriptor registered by another account must not consume ours.
    consent.note_preview("other-account", d, "deepseek", {"analyze"})
    first = client.post("/consent", json={"descriptor": d})
    second = client.post("/consent", json={"descriptor": d})
    assert first.status_code == 200 and second.status_code == 409
    seen = []
    monkeypatch.setattr(ai, "provider", lambda grant=None, purpose="analyze": (seen.append(grant), ai.Mock())[1])
    assert client.post(
        "/records", json={"content": TEXT, "record_date": DAY},
        headers={"X-External-Consent": first.json()["token"]},
    ).status_code == 200
    assert seen and consent.allows(seen[-1], "analyze")


def test_pending_and_grants_are_pruned_and_account_isolated(client, monkeypatch):
    enable_real(client, monkeypatch)
    # Expired preview is removed by _prune and cannot issue a token.
    info = preview(client, consent_scope(TEXT, DAY))
    owner = client.get("/me").json()["id"]
    key = (owner, info["descriptor"])
    assert key in consent._PENDING
    consent._PENDING[key]["expires"] = 0
    assert client.post("/consent", json={"descriptor": info["descriptor"]}).status_code == 409
    assert key not in consent._PENDING
    # Cross-account previews are keyed separately and cannot be consumed.
    consent.note_preview("account-b", "d" * 32, "deepseek", {"analyze"})
    assert consent.take_preview("account-a", "d" * 32) is None
    assert consent.take_preview("account-b", "d" * 32) is not None
    # Expired grants are pruned on consume.
    token = consent.issue(owner, "deepseek", "e" * 32, {"analyze"})
    consent._GRANTS[token]["expires"] = 0
    assert consent.consume(owner, token, "e" * 32) is None
    assert token not in consent._GRANTS


def test_concurrent_issuance_consumes_preview_once(monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    enable_real(None, monkeypatch)
    descriptor = "f" * 32
    consent.note_preview("u", descriptor, "deepseek", {"analyze"})
    with ThreadPoolExecutor(max_workers=8) as pool:
        outcomes = list(pool.map(lambda _: consent.take_preview("u", descriptor), range(8)))
    assert sum(x is not None for x in outcomes) == 1


# --- Round 3: history snapshot consistency ------------------------------------

def test_history_change_blocks_external_and_requires_reconfirm(client, monkeypatch):
    rid = client.post("/records", json={"content": TEXT, "record_date": DAY}).json()["id"]
    enable_real(client, monkeypatch)
    seen = []
    monkeypatch.setattr(ai, "provider", lambda grant=None, purpose="analyze": (seen.append(grant), ai.Mock())[1])
    info = preview(client, {"operation": "answer", "q": "人工智能"})
    token = token_for(client, {"operation": "answer", "q": "人工智能"})
    # History content changes between preview and send: descriptor must differ.
    assert client.put(f"/records/{rid}", json={
        "content": TEXT + "新增的一段历史内容。", "record_date": DAY,
        "version": client.get(f"/records/{rid}").json()["record"]["version"],
    }).status_code == 200
    after = preview(client, {"operation": "answer", "q": "人工智能"})
    assert after["descriptor"] != info["descriptor"]
    before = len(seen)
    a = client.post("/chat", json={"q": "人工智能"}, headers={"X-External-Consent": token}).json()
    assert len(seen) > before and seen[-1] is None
    assert a["provider"] == "local"


def test_confirmed_history_is_not_retrieved_twice(client, monkeypatch):
    client.post("/records", json={"content": TEXT, "record_date": DAY})
    enable_real(client, monkeypatch)
    seen = []
    monkeypatch.setattr(ai, "provider", lambda grant=None, purpose="analyze": (seen.append(grant), ai.Mock())[1])
    import app.dialogue as dialogue

    def forbidden(*args, **kwargs):
        raise AssertionError("actual send must use the confirmed snapshot")

    monkeypatch.setattr(dialogue, "retrieve", forbidden)
    token = token_for(client, {"operation": "answer", "q": "人工智能"})
    r = client.post("/chat", json={"q": "人工智能"}, headers={"X-External-Consent": token})
    assert r.status_code == 200 and seen and consent.allows(seen[-1], "answer")
    # A stale snapshot must never reach the model.
    monkeypatch.setattr(dialogue, "snapshot_current", lambda *a, **k: False)
    token2 = token_for(client, {"operation": "answer", "q": "人工智能"})
    before = len(seen)
    a = client.post("/chat", json={"q": "人工智能"}, headers={"X-External-Consent": token2}).json()
    assert len(seen) == before and a["provider"] == "local" and "重新确认" in a["message"]


# --- Round 4: preview retrieval failure => zero outbound ------------------------

def test_failed_history_preview_never_authorizes_external_send(client, monkeypatch):
    assert client.post("/records", json={"content": TEXT, "record_date": DAY}).status_code == 200
    enable_real(client, monkeypatch)
    from app import dialogue, main

    scope = {"operation": "answer", "q": "人工智能"}
    # A token issued while retrieval was healthy must not be usable afterwards.
    token = token_for(client, scope)
    seen = []
    monkeypatch.setattr(
        ai, "provider",
        lambda grant=None, purpose="analyze": (seen.append(grant), ai.Mock())[1],
    )

    def broken(*args, **kwargs):
        raise RuntimeError("synthetic history retrieval failure")

    monkeypatch.setattr(main, "retrieve", broken)
    # A failed preview cannot register a pending confirmation or mint a grant.
    p = preview(client, scope)
    assert p["history_scope"] == "历史片段范围暂不可用"
    assert client.post("/consent", json={"descriptor": p["descriptor"]}).status_code == 409
    # A live token must not turn into an outbound call without the exact snapshot.
    a = client.post("/chat", json={"q": "人工智能"}, headers={"X-External-Consent": token})
    assert a.status_code == 200 and a.json()["provider"] == "local"
    assert seen and seen[-1] is None
    assert all(not consent.allows(g, "answer") for g in seen)


def test_respond_without_snapshot_forces_local_under_live_grant(client, monkeypatch):
    assert client.post("/records", json={"content": TEXT, "record_date": DAY}).status_code == 200
    enable_real(client, monkeypatch)
    from app import dialogue
    from app.db import Session
    from app.search import Query

    owner = client.get("/me").json()["id"]
    seen = []
    monkeypatch.setattr(
        ai, "provider",
        lambda grant=None, purpose="analyze": (seen.append(grant), ai.Mock())[1],
    )
    token = consent.issue(owner, "deepseek", "a" * 32, {"answer"})
    grant = consent.consume(owner, token, "a" * 32)
    assert consent.allows(grant, "answer")
    with Session() as db:
        r = dialogue.respond(db, owner, Query(q="人工智能"), grant, None)
    assert r["provider"] == "local"
    assert seen and all(not consent.allows(g, "answer") for g in seen)
