"""A counting stand-in for the DeepSeek network. Only the transport is fake."""

import json

import httpx2 as http
from app import ai
from app.db import config
from pydantic import SecretStr


def reply(data):
    if "materials" in data:
        q = data["materials"][0]["text"][:12]
        return {
            "theme": "假接口主题",
            "quotes": [{"index": 0, "quote": q}],
            "inferences": [{"text": "假接口推测", "cites": [{"index": 0, "quote": q}]}],
            "questions": [],
        }
    quote = data["sources"][0]["quote"][:8]
    return {"citations": [{"index": 0, "quote": quote}], "interpretation": "假接口解读"}


class FakeAI:
    def __init__(self):
        self.calls, self.fail, self.gate, self.answer = [], 0, None, reply

    def handle(self, req):
        self.calls.append(req)
        if self.gate:
            self.gate.wait(10)
        if self.fail:
            return http.Response(503, json={"error": {"message": "busy"}})
        body = json.loads(req.content)
        data = json.loads(body["messages"][1]["content"])
        content = json.dumps(self.answer(data), ensure_ascii=False)
        return http.Response(
            200,
            json={
                "id": "fake",
                "created": 0,
                "model": body["model"],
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


def install(monkeypatch):
    """Real provider selection and endpoint check; the network is replaced."""
    fake = FakeAI()
    transport = http.Client(transport=http.MockTransport(fake.handle))
    real = ai.DeepSeek
    monkeypatch.setattr(config, "deepseek_api_key", SecretStr("test-only"))
    monkeypatch.setattr(config, "ai_provider", "deepseek")
    monkeypatch.setattr(ai, "DeepSeek", lambda: real(transport))
    return fake
