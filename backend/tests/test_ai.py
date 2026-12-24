import json
import threading
import time

from app.db import AIResult, Session
from sqlalchemy import select

from .fakeai import install
from .test_explore import CODEX_A, CODEX_B, IDEA
from .test_extraction import add


def setup(client):
    a = add(client, CODEX_A, "2026-12-20")
    b = add(client, CODEX_B, "2026-12-22")
    i = client.post("/ideas", json={"content": IDEA}).json()["id"]
    return a, b, i


def ask(nodes, task="distill", **kw):
    return dict(task=task, nodes=nodes, question=kw.pop("question", "我为什么等到熟悉才行动？"), **kw)


def test_no_cloud_call_without_an_explicit_run(client, monkeypatch):
    fake = install(monkeypatch)
    a, b, i = setup(client)
    nodes = [f"r:{a}", f"r:{b}", f"i:{i}"]
    url = "/records/" + a
    row = client.get(url).json()["record"]
    calls = [
        client.get("/me"),
        client.get("/mode"),
        client.post("/logout"),
        client.post("/login", json=client.credentials),
        client.put(url, json=dict(content=CODEX_A + "补一句。", record_date="2026-12-20", version=row["version"], tags=["工具"], weather="fog", emotions=[{"name": "平静"}], place_name="家")),
        client.get("/records"),
        client.get(url),
        client.post(url + "/retry"),
        client.post("/archive", json={"q": "Codex", "tags": ["工具"]}),
        client.post("/memories", json={}),
        client.post("/search", json={"q": "Codex", "mode": "keyword"}),
        client.get("/tags"),
        client.get("/suggestions"),
        client.post("/ideas", json={"content": "随手记", "client_id": "a" * 32}),
        client.post("/ideas/search", json={"q": "工作流"}),
        client.post("/ideas/" + i + "/notes", json={"content": "补充"}),
        client.post("/links", json={"a": nodes[0], "b": nodes[2], "label": "启发"}),
        client.get("/links", params={"node": nodes[0]}),
        client.post("/explore/discover", json={"node": nodes[0]}),
        client.post("/explore/discover", json={}),
        client.post("/explore/materials", json={"nodes": nodes}),
        client.post("/explore/map", json={}),
        client.post("/ai/preview", json=ask(nodes)),
        client.post("/ai/preview", json=ask([], task="chat", question="Codex")),
        client.post("/import/local", json={"v": 1, "ideas": [], "links": [], "observations": []}),
        client.delete("/ideas/" + i),
        client.delete(url),
    ]
    assert all(r.is_success for r in calls), [r.text for r in calls if not r.is_success]
    assert fake.calls == []


def test_preview_run_reuse_and_invalidation(client, monkeypatch):
    fake = install(monkeypatch)
    a, b, i = setup(client)
    nodes = [f"r:{a}", f"r:{b}", f"i:{i}"]
    p = client.post("/ai/preview", json=ask(nodes)).json()
    assert p["enabled"] and not p["cached"] and p["question"] == "我为什么等到熟悉才行动？"
    assert [m["node"] for m in p["materials"]] == nodes and p["materials"][1]["text"] == CODEX_B
    r = client.post("/ai/run", json=ask(nodes, key=p["key"])).json()
    assert len(fake.calls) == 1 and not r["reused"]
    assert r["quotes"] == [{"node": nodes[0], "date": "2026-12-20", "quote": CODEX_A[:12]}]
    assert r["inferences"][0]["text"] == "假接口推测" and r["dropped"] == 0
    assert any(t["text"] == "Codex" for t in r["evidence"]["terms"])
    again = client.post("/ai/run", json=ask(nodes)).json()
    assert again["reused"] and len(fake.calls) == 1
    assert client.post("/ai/preview", json=ask(nodes)).json()["cached"]
    # A different question or prompt task is a different request.
    client.post("/ai/run", json=ask(nodes, task="explore"))
    assert len(fake.calls) == 2
    # Editing a source clears every result built from it.
    v = client.get(f"/ideas/{i}").json()["version"]
    client.patch(f"/ideas/{i}", json={"version": v, "starred": True})
    assert client.post("/ai/run", json=ask(nodes, key=p["key"])).status_code == 409
    with Session() as db:
        assert db.scalars(select(AIResult)).all() == []
    client.post("/ai/run", json=ask(nodes))
    assert len(fake.calls) == 3
    client.delete("/records/" + b)
    with Session() as db:
        assert db.scalars(select(AIResult).where(AIResult.record_ids.any(b))).all() == []


def test_failures_are_not_cached(client, monkeypatch):
    fake = install(monkeypatch)
    a, b, _ = setup(client)
    fake.fail = 1
    r = client.post("/ai/run", json=ask([f"r:{a}", f"r:{b}"]))
    assert r.status_code == 502
    failed = len(fake.calls)
    assert failed >= 1
    with Session() as db:
        assert db.scalars(select(AIResult)).all() == []
    fake.fail = 0
    assert client.post("/ai/run", json=ask([f"r:{a}", f"r:{b}"])).is_success
    assert len(fake.calls) == failed + 1


def test_concurrent_duplicates_make_one_call(client, monkeypatch):
    fake = install(monkeypatch)
    a, b, _ = setup(client)
    body = ask([f"r:{a}", f"r:{b}"])
    fake.gate = threading.Event()
    results = []
    worker = threading.Thread(target=lambda: results.append(client.post("/ai/run", json=body)))
    worker.start()
    for _ in range(200):
        if fake.calls:
            break
        time.sleep(0.02)
    assert len(fake.calls) == 1
    duplicates = [client.post("/ai/run", json=body) for _ in range(3)]
    assert {r.status_code for r in duplicates} == {409}
    fake.gate.set()
    worker.join(10)
    assert results[0].is_success and len(fake.calls) == 1
    assert client.post("/ai/run", json=body).json()["reused"] and len(fake.calls) == 1


def test_abandoned_claim_is_taken_over(client, monkeypatch):
    from app import assist

    fake = install(monkeypatch)
    a, b, _ = setup(client)
    body = ask([f"r:{a}", f"r:{b}"])
    hung = fake.gate = threading.Event()  # the first call hangs until the end
    late = []
    worker = threading.Thread(target=lambda: late.append(client.post("/ai/run", json=body)))
    worker.start()
    for _ in range(200):
        if fake.calls:
            break
        time.sleep(0.02)
    assert client.post("/ai/run", json=body).status_code == 409
    monkeypatch.setattr(assist, "LEASE", assist.timedelta(0))
    fake.gate = None
    assert client.post("/ai/run", json=body).is_success
    assert len(fake.calls) == 2
    hung.set()
    worker.join(10)
    # The late finisher lost its claim, so it cannot overwrite the stored result.
    assert late[0].status_code == 409
    assert client.post("/ai/run", json=body).json()["reused"]


def test_unverifiable_citations_are_dropped(client, monkeypatch):
    fake = install(monkeypatch)
    a, b, _ = setup(client)

    def forged(data):
        return {
            "theme": "假接口主题",
            "quotes": [{"index": 0, "quote": "从来没写过"}, {"index": 9, "quote": "Codex"}],
            "inferences": [{"text": "假接口推测", "cites": [{"index": 1, "quote": "编造"}]}],
            "questions": [{"text": "假接口问题", "cites": [{"index": 1, "quote": "Claude Code"}]}],
        }

    fake.answer = forged
    r = client.post("/ai/run", json=ask([f"r:{a}", f"r:{b}"])).json()
    assert r["quotes"] == [] and r["inferences"] == [] and r["dropped"] == 3
    assert r["questions"] == [{"text": "假接口问题", "cites": [{"node": f"r:{b}", "date": "2026-12-22", "quote": "Claude Code"}]}]

    fake.answer = lambda data: {"theme": "x", "quotes": [{"index": 0, "quote": "不存在"}]}
    r = client.post("/ai/run", json=ask([f"r:{a}"])).json()
    assert r["theme"] == "" and r["message"]


def test_mock_mode_is_disabled_not_simulated(client):
    a, b, _ = setup(client)
    r = client.post("/ai/run", json=ask([f"r:{a}", f"r:{b}"])).json()
    assert r == {"task": "distill", "enabled": False, "message": r["message"]}
    assert "未启用" in r["message"]
    assert not client.post("/ai/preview", json=ask([f"r:{a}"])).json()["enabled"]
    assert client.post("/ai/run", json=ask([])).status_code == 422


def test_chat_goes_through_the_same_entry(client, monkeypatch):
    fake = install(monkeypatch)
    rid = add(client)
    q = {"q": "人工智能"}
    first = client.post("/chat", json=q).json()
    assert len(fake.calls) == 1 and first["sources"][0]["id"] == rid
    assert client.post("/chat", json=q).json()["reused"] and len(fake.calls) == 1
    via = client.post("/ai/run", json=dict(task="chat", question="人工智能")).json()
    assert via["sources"] == first["sources"] and len(fake.calls) == 1
    # Reviewing a memory changes what chat would send.
    fact = client.get("/records/" + rid).json()["facts"][0]
    client.patch(f"/records/{rid}/facts/{fact['id']}", json={"status": "confirmed"})
    client.post("/chat", json=q)
    assert len(fake.calls) == 2


def test_results_are_per_account(client, other, monkeypatch):
    fake = install(monkeypatch)
    a, b, _ = setup(client)
    client.post("/ai/run", json=ask([f"r:{a}", f"r:{b}"]))
    assert other.post("/ai/run", json=ask([f"r:{a}", f"r:{b}"])).status_code == 404
    assert other.post("/ai/preview", json=ask([f"r:{a}"])).status_code == 404
    x, y = add(other, CODEX_A, "2026-12-20"), add(other, CODEX_B, "2026-12-22")
    r = other.post("/ai/run", json=ask([f"r:{x}", f"r:{y}"])).json()
    assert not r["reused"] and len(fake.calls) == 2


def test_chat_preview_lists_the_confirmed_memories_it_sends(client, monkeypatch):
    fake = install(monkeypatch)
    rid = add(client)
    fact = client.get("/records/" + rid).json()["facts"][0]
    client.patch(f"/records/{rid}/facts/{fact['id']}", json={"status": "confirmed", "content": "我在学人工智能"})
    p = client.post("/ai/preview", json=dict(task="chat", question="人工智能")).json()
    assert {"node": f"m:{fact['id']}", "kind": "memory", "text": "我在学人工智能"}.items() <= next(
        m for m in p["materials"] if m["kind"] == "memory"
    ).items()
    client.post("/ai/run", json=dict(task="chat", question="人工智能", key=p["key"]))
    body = json.loads(fake.calls[0].content)
    sent = json.loads(body["messages"][1]["content"])["sources"]
    listed = {m["text"] for m in p["materials"]}
    assert all(s["quote"] in listed and all(f["fact_content"] in listed for f in s["facts"]) for s in sent)
