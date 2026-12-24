import time

from app.db import Embedding, Fact, Record, Session, User, config
from sqlalchemy import select

from .test_extraction import add

CODEX_A = "Codex 办事还是挺靠谱。"
CODEX_B = "今天用 Codex 和 Claude Code 搭建了一个自动开发工作流，对拾光项目进行了进一步开发。"
IDEA = "为什么之前没有想到过搭建工作流？是不是因为之前对 Codex 不够熟悉？"


def discover(c, node=None, **kw):
    return c.post("/explore/discover", json=dict(node=node, **kw)).json()


def test_codex_pair_links_with_real_evidence(client):
    a = add(client, CODEX_A, "2026-12-20")
    b = add(client, CODEX_B, "2026-12-22")
    i = client.post("/ideas", json={"content": IDEA}).json()["id"]
    found = discover(client, f"r:{a}")
    assert found["message"] == ""
    hit = next(h for h in found["items"] if h["b"]["node"] == f"r:{b}")
    assert hit["evidence"]["terms"] == ["Codex"]
    assert hit["evidence"]["quotes"][f"r:{a}"] in CODEX_A
    idea = discover(client, f"i:{i}")["items"]
    pair = next(h for h in idea if h["b"]["node"] == f"r:{b}")
    assert {"Codex", "搭建了一个自动开发工作流"} & set(pair["evidence"]["terms"]) or "工作流" in "".join(pair["evidence"]["terms"])
    whole = discover(client)["items"]
    assert any({h["a"]["node"], h["b"]["node"]} == {f"r:{a}", f"r:{b}"} for h in whole)


def test_weak_overlap_returns_explicit_empty(client):
    a = add(client, "今天一个人在家的时候，觉得有点累。", "2026-12-20")
    add(client, "今天和一个朋友吃饭的时候聊了很多。", "2026-12-20")
    found = discover(client, f"r:{a}")
    assert found == {"items": [], "message": "暂时没有发现足够明确的联系。"}
    assert discover(client) == found


def test_tags_and_confirmed_memories_are_evidence(client):
    a = client.post("/records", json=dict(content="去看海", record_date="2026-12-01", tags=["旅行"])).json()["id"]
    b = client.post("/records", json=dict(content="收拾行李", record_date="2026-12-09", tags=["旅行"])).json()["id"]
    c = add(client, "我很开心。", "2026-12-10")
    d = add(client, "我很开心。", "2026-12-11")
    hit = discover(client, f"r:{a}")["items"][0]
    assert hit["b"]["node"] == f"r:{b}" and hit["evidence"]["tags"] == ["旅行"]
    assert not hit["evidence"]["same_day"]
    # A pending rule guess is not evidence; a confirmed memory is.
    with Session.begin() as db:
        for rid in (c, d):
            f = db.scalar(select(Fact).where(Fact.record_id == rid))
            f.confirmation_status, f.fact_content = "confirmed", "被朋友理解"
    with Session.begin() as db:
        db.get(Record, d).content = "嗯。"
    found = discover(client, f"r:{c}")["items"]
    assert found[0]["b"]["node"] == f"r:{d}" and found[0]["evidence"]["memories"] == ["被朋友理解"]


def test_ignored_and_linked_pairs_are_not_suggested(client):
    a, b = add(client, CODEX_A), add(client, CODEX_B)
    client.post("/links", json={"a": f"r:{a}", "b": f"r:{b}", "status": "ignored"})
    assert discover(client, f"r:{a}")["items"] == []
    assert client.post("/explore/map", json={}).json()["edges"] == []


def test_semantic_neighbours_when_vectors_exist(client, monkeypatch):
    a, b = add(client, "收到录取通知书。"), add(client, "升学的好消息。")
    with Session.begin() as db:
        owner = db.scalar(select(User.id).where(User.name == client.credentials["name"]))
        for rid, v in ((a, [1.0, 0.0]), (b, [0.9, 0.1])):
            db.add(Embedding(user_id=owner, record_id=rid, model="fake", offset=0, embedding=v + [0.0] * 1022))
    monkeypatch.setattr(config, "embedding_model", "fake")
    hit = discover(client, f"r:{a}")["items"][0]
    assert hit["b"]["node"] == f"r:{b}" and hit["evidence"]["similarity"] > 0.9
    assert hit["evidence"]["terms"] == []


def test_materials_layers_and_verbatim_questions(client):
    a = add(client, CODEX_A, "2026-12-20")
    b = add(client, CODEX_B, "2026-12-22")
    i = client.post("/ideas", json={"content": IDEA, "tags": ["工具"]}).json()["id"]
    m = client.post(
        "/explore/materials",
        json={"nodes": [f"r:{a}", f"r:{b}", f"i:{i}"], "question": "我为什么等到熟悉才行动？"},
    ).json()
    assert [x["node"] for x in m["items"]] == [f"r:{a}", f"r:{b}", f"i:{i}"]
    assert m["items"][1]["content"] == CODEX_B
    codex = next(t for t in m["common"]["terms"] if t["text"] == "Codex")
    assert len(codex["nodes"]) == 3
    assert m["span"] == {"first": "2026-12-20", "last": m["items"][-1]["date"]}
    texts = [q["text"] for q in m["questions"]]
    assert texts[0] == "我为什么等到熟悉才行动？"
    assert all(q["text"] in IDEA for q in m["questions"][1:]) and len(texts) == 3
    by_tag = client.post("/explore/materials", json={"tags": ["工具"]}).json()
    assert [x["node"] for x in by_tag["items"]] == [f"i:{i}"]
    assert by_tag["message"] == "暂时没有发现足够明确的联系。"
    period = client.post("/explore/materials", json={"start": "2026-12-21", "end": "2026-12-22"}).json()
    assert f"r:{b}" in [x["node"] for x in period["items"]]
    assert client.post("/explore/materials", json={}).status_code == 422
    assert client.post("/explore/materials", json={"nodes": ["r:" + "0" * 32]}).status_code == 404


def test_star_map_limits_focus_and_edges(client):
    a, b = add(client, CODEX_A), add(client, CODEX_B)
    i = client.post("/ideas", json={"content": "随手一想"}).json()["id"]
    link = client.post("/links", json={"a": f"r:{a}", "b": f"i:{i}", "label": "启发"}).json()
    fact = client.get(f"/records/{b}").json()["facts"]
    if fact:
        client.patch(f"/records/{b}/facts/{fact[0]['id']}", json={"status": "confirmed"})
    for n in range(6):
        add(client, f"无关的第{n}篇。", "2026-01-0" + str(n + 1))
    g = client.post("/explore/map", json={"limit": 5}).json()
    assert len([n for n in g["nodes"] if n["kind"] != "memory"]) == 5 and g["truncated"]
    full = client.post("/explore/map", json={"limit": 60}).json()
    kinds = {e["kind"] for e in full["edges"]}
    assert {"confirmed", "suggested"} <= kinds
    confirmed = next(e for e in full["edges"] if e["kind"] == "confirmed")
    assert confirmed["id"] == link["id"] and confirmed["label"] == "启发"
    suggested = next(e for e in full["edges"] if e["kind"] == "suggested")
    assert suggested["evidence"]["terms"]
    assert all(e["kind"] != "source" or e["b"] == f"r:{b}" for e in full["edges"])
    local = client.post("/explore/map", json={"focus": f"r:{a}"}).json()
    assert {n["node"] for n in local["nodes"] if n["kind"] != "memory"} == {f"r:{a}", f"r:{b}", f"i:{i}"}
    assert client.post("/explore/map", json={"focus": "r:" + "0" * 32}).status_code == 404


def test_explore_isolation(client, other):
    a, b = add(client, CODEX_A), add(client, CODEX_B)
    add(other, CODEX_B)
    assert other.post("/explore/discover", json={"node": f"r:{a}"}).status_code == 404
    assert other.post("/explore/materials", json={"nodes": [f"r:{a}"]}).status_code == 404
    assert other.post("/explore/map", json={"focus": f"r:{b}"}).status_code == 404
    assert other.post("/explore/discover", json={}).json()["items"] == []
    nodes = other.post("/explore/map", json={}).json()["nodes"]
    assert len(nodes) == 1 and nodes[0]["node"] not in (f"r:{a}", f"r:{b}")


def test_discovery_scales_to_a_large_journal(client):
    with Session.begin() as db:
        owner = db.scalar(select(User.id).where(User.name == client.credentials["name"]))
        for n in range(2000):
            db.add(Record(user_id=owner, record_date="2026-01-01",
                          content=f"第{n}天，读书{n % 37}章，跑步，想到工作流和项目{n % 101}的进展。" * 3))
    rid = add(client, CODEX_B)
    started = time.monotonic()
    assert client.post("/explore/discover", json={"node": f"r:{rid}"}).status_code == 200
    assert client.post("/explore/discover", json={}).status_code == 200
    assert time.monotonic() - started < 20


def test_materials_names_entries_without_any_connection(client):
    a = add(client, CODEX_A, "2026-12-20")
    b = add(client, CODEX_B, "2026-12-22")
    c = add(client, "清晨五点醒了，窗外有雾。", "2026-12-23")
    m = client.post("/explore/materials", json={"nodes": [f"r:{a}", f"r:{b}", f"r:{c}"]}).json()
    assert m["isolated"] == [f"r:{c}"]
    alone = client.post("/explore/materials", json={"nodes": [f"r:{c}"]}).json()
    assert alone["isolated"] == []
