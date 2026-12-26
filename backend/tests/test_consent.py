"""SG-07 backend consent gate checks (run in the isolated PG environment)."""

from app import ai, consent
from app.db import config


def test_grant_is_one_shot_and_bound(monkeypatch):
    monkeypatch.setattr(config, "ai_provider", "deepseek")
    descriptor = consent.fingerprint("deepseek", "analyze", ["m1", "m2"])
    token = consent.issue("u1", "deepseek", descriptor, {"analyze"})
    grant = consent.consume("u1", token, descriptor)
    assert grant and consent.allows(grant, "analyze")
    assert not consent.allows(grant, "vision")
    # Duplicate submission cannot reuse a consumed grant (no double billing).
    assert consent.consume("u1", token, descriptor) is None
    # A wider scope or another account needs a fresh confirmation.
    t2 = consent.issue("u1", "deepseek", descriptor, {"analyze"})
    assert consent.consume("u1", t2, consent.fingerprint("deepseek", "analyze", ["m1", "m2", "m3"])) is None
    t3 = consent.issue("u1", "deepseek", descriptor, {"analyze"})
    assert consent.consume("u2", t3, descriptor) is None
    # Switching the provider invalidates the old grant.
    t4 = consent.issue("u1", "deepseek", descriptor, {"analyze"})
    monkeypatch.setattr(config, "ai_provider", "mock")
    assert consent.consume("u1", t4, descriptor) is None


def test_preview_and_issue_are_backend_derived(client, monkeypatch):
    monkeypatch.setattr(config, "ai_provider", "deepseek")
    p = client.post(
        "/consent/preview",
        json={
            "operation": "analyze",
            "attachment_ids": [],
            "attachment_kinds": [],
            "has_content": True,
        },
    )
    assert p.status_code == 200
    info = p.json()
    assert info["required"] and info["provider"] == "deepseek"
    assert info["history_scope"] and info["descriptor"]
    # A forged descriptor cannot obtain a token.
    assert client.post("/consent", json={"descriptor": "0" * 32, "preview": info["preview"]}).status_code == 409
    ok = client.post("/consent", json={"descriptor": info["descriptor"], "preview": info["preview"]})
    assert ok.status_code == 200 and ok.json()["token"]


def test_direct_call_without_grant_never_goes_external(client, monkeypatch):
    monkeypatch.setattr(config, "ai_provider", "deepseek")
    seen = []

    def spy(grant=None, purpose="analyze"):
        seen.append(grant)
        return ai.Mock()

    monkeypatch.setattr(ai, "provider", spy)
    r = client.post("/records", json={"content": "合成正文，窗边读书", "record_date": "2026-11-18"})
    assert r.status_code == 200
    assert seen and all(g is None for g in seen)
    # The record is still saved and readable after the consent is absent.
    rid = r.json()["id"]
    assert client.get("/records/" + rid).json()["record"]["content"] == "合成正文，窗边读书"


def test_granted_call_passes_consumed_grant(client, monkeypatch):
    monkeypatch.setattr(config, "ai_provider", "deepseek")
    info = client.post(
        "/consent/preview",
        json={
            "operation": "analyze",
            "attachment_ids": [],
            "attachment_kinds": [],
            "has_content": True,
        },
    ).json()
    token = client.post("/consent", json={"descriptor": info["descriptor"], "preview": info["preview"]}).json()["token"]
    seen = []

    def spy(grant=None, purpose="analyze"):
        seen.append(grant)
        return ai.Mock()

    monkeypatch.setattr(ai, "provider", spy)
    r = client.post(
        "/records",
        json={"content": "合成正文，窗边读书", "record_date": "2026-11-18"},
        headers={"X-External-Consent": token},
    )
    assert r.status_code == 200
    assert seen and seen[0] is not None and consent.allows(seen[0], "analyze")
