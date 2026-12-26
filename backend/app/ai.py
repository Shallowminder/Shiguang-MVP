import json
import re
from typing import Literal, Protocol

from openai import OpenAI
from pydantic import BaseModel, Field, ValidationError

from . import consent, prompts
from .db import config


class Candidate(BaseModel):
    fact_type: Literal[
        "event",
        "person",
        "emotion",
        "activity",
        "topic",
        "goal",
        "time",
        "location",
        "weather",
        "custom",
        "preference",
    ]
    fact_content: str = Field(min_length=1, max_length=300, pattern=r"\S")
    source_quote: str = Field(min_length=1, max_length=300, pattern=r"\S")
    confidence: float = Field(ge=0, le=1)


class Extraction(BaseModel):
    facts: list[Candidate] = Field(max_length=16)


class Provider(Protocol):
    def generate(
        self, prompt: str, data: dict, schema: type[BaseModel]
    ) -> BaseModel: ...


class DeepSeek:
    def __init__(self, transport=None):
        if not config.deepseek_api_key.get_secret_value() or not config.deepseek_model:
            raise RuntimeError("missing DeepSeek configuration")
        if config.deepseek_base_url.rstrip("/") != "https://api.deepseek.com":
            raise RuntimeError("invalid DeepSeek endpoint")
        self.client = OpenAI(
            api_key=config.deepseek_api_key.get_secret_value(),
            base_url=config.deepseek_base_url,
            timeout=20,
            max_retries=2,
            http_client=transport,
        )

    def generate(self, prompt, data, schema):
        for attempt in range(2):
            r = self.client.chat.completions.create(
                model=config.deepseek_model,
                messages=[
                    {"role": "system", "content": prompt},
                    {"role": "user", "content": json.dumps(data, ensure_ascii=False)},
                ],
                response_format={"type": "json_object"},
                max_tokens=3600,
                extra_body={"thinking": {"type": "disabled"}},
            )
            try:
                return schema.model_validate_json(r.choices[0].message.content or "")
            except (ValidationError, IndexError):
                if attempt:
                    raise ValueError("invalid provider response") from None


class Mock:
    def generate(self, prompt, data, schema):
        if prompt == prompts.ANSWER:
            # Offline mode can only surface literal matches or explicitly corrected
            # memories; it never invents a narrative.
            correction_question = any(
                word in data["question"] for word in ("修改", "修正", "更正", "纠正")
            )
            citations = []
            for source in data["sources"]:
                if source.get("matched"):
                    citations.append(
                        {"index": source["index"], "quote": source["quote"]}
                    )
                for fact in source.get("facts", []):
                    if fact.get("matched") or (
                        fact.get("user_corrected")
                        and (correction_question or source.get("matched"))
                    ):
                        citations.append(
                            {
                                "index": source["index"],
                                "quote": fact["fact_content"],
                                "fact_id": fact["id"],
                            }
                        )
            return schema(citations=citations[:6])
        rules = {
            "topic": "人工智能|AI|会计|计算机|职业|算法|网球|旅行|读书",
            "emotion": "开心|高兴|快乐|失落|难过|焦虑|兴奋|担心|迷茫",
            "time": "今天|最近|昨天|周末|去年[一二三四五六七八九十]+月",
            "weather": "晴天|阴天|雨天|下雪|下雨|晴朗",
            "person": "朋友|老师|同学|家人|父母|同事",
            "location": "校园|图书馆|学校|公园|车站",
            "activity": "学习|跑步|散步|爬山|游泳|打球",
            "preference": r"(?:喜欢|热爱|对)[^，。！？\n]{1,26}(?:兴趣|好奇|$)",
        }
        facts = []
        for kind, pattern in rules.items():
            for quote in dict.fromkeys(re.findall(pattern, data["content"], re.I)):
                facts.append(
                    Candidate(
                        fact_type=kind,
                        fact_content=quote,
                        source_quote=quote,
                        confidence=0.5,
                    )
                )
        return Extraction(facts=facts[:16])


def provider(grant=None, purpose="analyze") -> Provider:
    # Backend gate: no valid one-shot grant => local/mock processing only.
    if not consent.allows(grant, purpose):
        return Mock()
    return DeepSeek()


def effective_provider(grant=None, purpose="analyze") -> str:
    """The service that actually produced the result, for source labelling.

    A cancelled consent falls back to the local extractor/answerer, so facts
    and answers must never be attributed to the external model.
    """
    if config.ai_provider == "mock":
        return "mock"
    return config.ai_provider if consent.allows(grant, purpose) else "local"


def extract(content, day, grant=None):
    result = provider(grant, "analyze").generate(
        prompts.EXTRACT, {"content": content, "record_date": day}, Extraction
    )
    valid = [
        f
        for f in result.facts
        if f.source_quote in content and "\x00" not in f.fact_content
    ]
    if result.facts and not valid:
        raise ValueError("no verifiable quotes")
    return valid
