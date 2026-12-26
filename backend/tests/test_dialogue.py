from app import ai
from app.dialogue import Answer

from .test_extraction import add, text


def test_first_mention(client):
    add(client, "今天又看了人工智能的课。", "2026-12-16")
    first = add(client)
    a = client.post("/chat", json={"q": "我最早是什么时候开始对 AI 感兴趣的？"}).json()
    assert a["sources"][0]["id"] == first and a["sources"][0]["quote"] in text
    assert "2026-11-16" in a["message"] and "无法确定" in a["message"]
    assert (
        client.post(
            "/feedback", json=dict(answer_id=a["id"], action="helpful", record_id=first)
        ).status_code
        == 200
    )


def test_earliest_citation_not_displaced_by_unrelated_correction(client):
    rid = add(client, "最近我开始对人工智能感兴趣。以前我以为自己会学会计。")
    url = "/records/" + rid
    fact = next(f for f in client.get(url).json()["facts"] if f["source_quote"] == "会计")
    assert client.patch(
        url + "/facts/" + fact["id"],
        json={"status": "confirmed", "content": "跨领域探索"},
    ).is_success
    answer = client.post("/chat", json={"q": "我最早是什么时候开始对 AI 感兴趣的？"}).json()
    assert "人工智能" in answer["sources"][0]["quote"]
    answer = client.post("/chat", json={"q": "最早提到过跨领域探索"}).json()
    assert answer["sources"][0]["quote"] == "跨领域探索"


def test_unknown(client):
    add(client)
    a = client.post("/chat", json={"q": "我什么时候搬去巴黎的？"}).json()
    assert "无法确定" in a["message"] and not a["sources"]


def test_untrusted_citation(client, monkeypatch):
    add(client)
    for index, quote in [(8, "人工智能"), (0, "根本没有说过")]:

        def forged(*args):
            return Answer(
                citations=[{"index": index, "quote": quote}], interpretation="不可靠"
            )

        monkeypatch.setattr(ai.Mock, "generate", forged)
        a = client.post("/chat", json={"q": "人工智能"}).json()
        assert not a["sources"] and not a["interpretation"]


def test_change_requires_two_days(client):
    add(client)
    a = client.post("/chat", json={"q": "对人工智能的兴趣发生过什么变化？"}).json()
    assert "无法确定" in a["message"]


def test_sdk_grounded_answer_and_retry(client, monkeypatch, granted):
    import json

    import httpx2 as http
    from app.db import config
    from pydantic import SecretStr

    rid = add(client)
    seen = []

    def handle(req):
        seen.append(req)
        if len(seen) == 1:
            return http.Response(503, json={"error": {"message": "busy"}})
        query = json.loads(json.loads(req.content)["messages"][1]["content"])
        src = query["sources"][0]
        assert src["quote"] == text and "user_id" not in src
        content = json.dumps(
            {
                "citations": [
                    {"index": 0, "quote": "最近我开始对人工智能产生很大兴趣。"}
                ],
                "interpretation": "你提到了对技术的兴趣。",
            }
        )
        return http.Response(
            200,
            json={
                "id": "synthetic",
                "created": 0,
                "model": config.deepseek_model,
                "object": "chat.completion",
                "choices": [
                    {
                        "index": 0,
                        "finish_reason": "stop",
                        "message": {"role": "assistant", "content": content},
                    }
                ],
            },
        )

    monkeypatch.setattr(config, "deepseek_api_key", SecretStr("test-only"))
    monkeypatch.setattr(config, "ai_provider", "deepseek")
    with http.Client(transport=http.MockTransport(handle)) as transport:
        monkeypatch.setattr(ai, "provider", lambda grant=None, purpose="analyze": ai.DeepSeek(transport))
        headers = granted({"operation": "answer", "q": "人工智能"})
        a = client.post("/chat", json={"q": "人工智能"}, headers=headers).json()
        assert len(seen) == 2 and a["sources"][0]["id"] == rid
        assert a["sources"][0]["quote"] in text and a["interpretation"]


def test_dialogue_uses_user_corrected_memory(client):
    rid = add(client, "今天和朋友看电影，我很开心。", "2026-12-16")
    url = "/records/" + rid
    fact = next(
        f for f in client.get(url).json()["facts"] if f["fact_type"] == "emotion"
    )
    client.patch(
        url + "/facts/" + fact["id"],
        json={"status": "confirmed", "content": "和朋友一起看电影的体验很不好"},
    )

    answer = client.post("/chat", json={"q": "朋友、电影"}).json()
    assert any(
        source["id"] == rid
        and source["source_type"] == "fact"
        and source["quote"] == "和朋友一起看电影的体验很不好"
        and source["user_corrected"] is True
        for source in answer["sources"]
    )
