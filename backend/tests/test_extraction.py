import json

import httpx2 as http
from app import ai
from app.db import config
from pydantic import SecretStr

text = "最近我开始对人工智能产生很大兴趣。以前我觉得自己应该沿着会计专业继续发展，但最近越来越想接触计算机、算法和技术。我发现自己好像一直对新事物充满好奇。"


def add(c, content=text, day="2026-11-16"):
    return c.post("/records", json={"content": content, "record_date": day}).json()[
        "id"
    ]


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


def test_only_manual_chat_reaches_deepseek(client, monkeypatch):
    requests = []

    def handle(req):
        requests.append(req)
        body = json.loads(req.content)
        assert str(req.url) == "https://api.deepseek.com/chat/completions"
        assert body["response_format"]["type"] == "json_object"
        result = json.dumps({"citations": [{"index": 0, "quote": "人工智能"}]})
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
    real = ai.DeepSeek
    with http.Client(transport=http.MockTransport(handle)) as transport:
        # Keep the real provider() selection; only the network is replaced.
        monkeypatch.setattr(ai, "DeepSeek", lambda: real(transport))
        url = "/records/" + add(client)

        def check_local():
            # process() swallows extraction errors, so count requests as well.
            data = client.get(url).json()
            assert requests == []
            assert data["record"]["processing_status"] == "ready"
            assert data["facts"]
            assert {f["provider"] for f in data["facts"]} == {"mock"}
            return data

        version = check_local()["record"]["version"]
        edited = text + "周末去打网球。"
        response = client.put(
            url,
            json=dict(content=edited, record_date="2026-11-17", version=version),
        )
        assert response.status_code == 200
        assert "网球" in {f["source_quote"] for f in check_local()["facts"]}
        assert client.post(url + "/retry").status_code == 200
        check_local()

        answer = client.post("/chat", json={"q": "人工智能"}).json()
        assert len(requests) == 1 and answer["provider"] == "deepseek"
        assert answer["sources"][0]["quote"] == "人工智能"


def test_failed_extraction_keeps_text_and_can_retry(client, monkeypatch):
    def fail(*args):
        raise ValueError("synthetic failure")

    with monkeypatch.context() as patch:
        patch.setattr(ai.Mock, "generate", fail)
        url = "/records/" + add(client)
    row = client.get(url).json()["record"]
    assert row["processing_status"] == "failed" and row["content"] == text
    client.post(url + "/retry")
    data = client.get(url).json()
    assert data["record"]["processing_status"] == "ready" and data["facts"]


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
