import json

import httpx2 as http
from app import ai
from tests.conftest import consent_scope
from app.db import config
from pydantic import SecretStr

text = "最近我开始对人工智能产生很大兴趣。以前我觉得自己应该沿着会计专业继续发展，但最近越来越想接触计算机、算法和技术。我发现自己好像一直对新事物充满好奇。"


def add(c, content=text, day="2026-11-16", headers=None):
    return c.post(
        "/records", json={"content": content, "record_date": day}, headers=headers
    ).json()["id"]


def test_user_review(client):
    url = "/records/" + add(client)
    f = client.get(url).json()["facts"][0]
    assert f["provider"] == "mock"
    assert f["source_quote"] in text and f["confirmation_status"] == "pending"
    target = url + "/facts/" + f["id"]
    assert (
        client.patch(
            target, json={"content": "跨领域探索", "status": "confirmed"}
        ).status_code
        == 200
    )
    client.post(url + "/retry")
    data = client.get(url).json()
    assert any(x["fact_content"] == "跨领域探索" for x in data["facts"])
    assert data["record"]["content"] == text
    assert (
        client.patch(target, json={"status": "rejected"}).json()["confirmation_status"]
        == "rejected"
    )


def test_sdk_transport(client, monkeypatch, granted):
    requests = []

    def handle(req):
        requests.append(req)
        body = json.loads(req.content)
        assert str(req.url) == "https://api.deepseek.com/chat/completions"
        assert body["response_format"]["type"] == "json_object"
        if len(requests) == 1:
            return http.Response(401, json={"error": {"message": "invalid"}})
        fact = dict(
            fact_type="topic",
            fact_content="技术",
            source_quote="人工智能",
            confidence=0.96,
        )
        result = json.dumps({"facts": [fact, dict(fact, source_quote="不存在的文字")]})
        return http.Response(
            200,
            json={
                "id": "fixture",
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

    monkeypatch.setattr(config, "deepseek_api_key", SecretStr("test-only"))
    monkeypatch.setattr(config, "ai_provider", "deepseek")
    with http.Client(transport=http.MockTransport(handle)) as transport:
        monkeypatch.setattr(ai, "provider", lambda grant=None, purpose="analyze": ai.DeepSeek(transport))
        headers = granted(consent_scope(text, "2026-11-16"))
        url = "/records/" + add(client, headers=headers)
        row = client.get(url).json()["record"]
        assert row["processing_status"] == "failed" and row["content"] == text
        client.post(url + "/retry", headers=granted({"operation": "reprocess", "record_id": url.rsplit("/", 1)[1]}))
        data = client.get(url).json()
        assert len(requests) == 2 and data["record"]["processing_status"] == "ready"
        assert data["facts"][0]["provider"] == "deepseek"
        assert (
            len(data["facts"]) == 1 and data["facts"][0]["source_quote"] == "人工智能"
        )


def test_correction_is_persisted_and_searchable(client):
    original = "今天和朋友看电影，我很开心。"
    rid = add(client, original, "2026-12-16")
    url = "/records/" + rid
    facts = client.get(url).json()["facts"]
    emotion = next(f for f in facts if f["fact_type"] == "emotion")

    response = client.patch(
        url + "/facts/" + emotion["id"],
        json={"status": "confirmed", "content": "和朋友一起看电影的体验很不好"},
    )
    assert response.status_code == 200
    assert response.json()["fact_content"] == "和朋友一起看电影的体验很不好"

    detail = client.get(url).json()
    corrected = next(f for f in detail["facts"] if f["id"] == emotion["id"])
    assert corrected["fact_content"] == "和朋友一起看电影的体验很不好"
    assert corrected["user_corrected"] is True
    assert detail["record"]["content"] == original

    result = client.post(
        "/search", json={"q": "很不好", "mode": "keyword"}
    ).json()
    hit = next(item for item in result["results"] if item["id"] == rid)
    assert hit["quote"] == original
    assert hit["matched_facts"] == [
        {
            "id": emotion["id"],
            "fact_type": "emotion",
            "fact_content": "和朋友一起看电影的体验很不好",
            "source_quote": "开心",
            "user_corrected": True,
        }
    ]

    original_search = client.post(
        "/search", json={"q": "开心", "mode": "keyword"}
    ).json()
    original_hit = next(item for item in original_search["results"] if item["id"] == rid)
    assert original_hit["quote"] == original
    assert original_hit["matched_facts"] == []

    correction_search = client.post(
        "/search", json={"q": "我修改过哪些记忆？", "mode": "keyword"}
    ).json()
    assert any(item["id"] == rid for item in correction_search["results"])
