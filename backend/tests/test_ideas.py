from .test_extraction import add, text


def idea(c, content="突然想到：工作流可以自动化。", **kw):
    r = c.post("/ideas", json=dict(content=content, **kw))
    assert r.status_code == 200, r.text
    return r.json()


def test_idea_lifecycle(client):
    rid = add(client)
    a = idea(
        client,
        source="excerpt",
        sources=[{"record_id": rid, "quote": "人工智能"}],
        tags=["AI"],
        weather="cloudy",
        emotions=[{"name": "好奇", "intensity": 4}],
        place_name="咖啡馆",
    )
    assert a["sources"] == [
        {"record_id": rid, "record_date": "2026-11-16", "quote": "人工智能", "gone": False}
    ]
    assert a["tags"] == ["AI"] and a["created_at"] and a["updated_at"]
    v = a["version"]
    url = "/ideas/" + a["id"]
    # Version check on edits.
    r = client.patch(url, json={"version": v, "content": "工作流可以拆分再自动化。", "starred": True})
    assert r.status_code == 200 and r.json()["starred"]
    assert client.patch(url, json={"version": v, "content": "旧版本"}).status_code == 409
    v = r.json()["version"]
    # Supplements are kept, each with its own time.
    client.post(url + "/notes", json={"content": "第一次补充"})
    b = client.post(url + "/notes", json={"content": "第二次补充：反馈机制"}).json()
    assert [n["content"] for n in b["notes"]] == ["第一次补充", "第二次补充：反馈机制"]
    assert b["notes"][0]["created_at"] <= b["notes"][1]["created_at"]
    assert b["version"] != v and b["updated_at"] >= r.json()["updated_at"]
    # Search covers notes; filters combine.
    def find(**q):
        return [i["id"] for i in client.post("/ideas/search", json=q).json()["items"]]

    assert find(q="反馈机制") == [a["id"]]
    assert find(tags=["ai"], starred=True, weather="cloudy", emotions=["好奇"], place="咖啡馆") == [a["id"]]
    c = client.patch(url, json={"version": b["version"], "archived": True}).json()
    assert c["archived_at"] and find() == [] and find(archived=True) == [a["id"]]
    assert find(archived=None) == [a["id"]]
    # Bad excerpts are refused.
    assert client.post("/ideas", json=dict(content="x", sources=[{"record_id": rid, "quote": "没说过"}])).status_code == 422
    assert client.post("/ideas", json=dict(content="x", sources=[{"record_id": "0" * 32, "quote": "a"}])).status_code == 404
    assert client.post("/ideas", json={"content": "  "}).status_code == 422


def test_idempotent_create_and_no_revival(client):
    data = dict(content="一句话的点子", client_id="d" * 32, tags=["灵感"])
    first = idea(client, **data)
    assert idea(client, **data)["id"] == first["id"]
    assert client.post("/ideas", json=dict(data, content="改了")).status_code == 409
    assert client.post("/ideas", json=dict(data, tags=[])).status_code == 409
    assert len(client.post("/ideas/search", json={}).json()["items"]) == 1
    assert client.delete("/ideas/" + first["id"]).is_success
    assert client.post("/ideas", json=data).status_code == 410
    assert client.get("/ideas/" + first["id"]).status_code == 404


def test_deleting_a_record_empties_its_excerpts(client):
    rid = add(client)
    a = idea(client, content="我的理解", source="excerpt", sources=[{"record_id": rid, "quote": "会计专业"}])
    client.delete("/records/" + rid)
    kept = client.get("/ideas/" + a["id"]).json()
    assert kept["content"] == "我的理解"
    assert kept["sources"] == [{"record_id": None, "record_date": "2026-11-16", "quote": "", "gone": True}]


def test_links_any_combination_and_many_per_pair(client):
    r1, r2 = add(client), add(client, "第二篇日记", "2026-11-20")
    i1 = idea(client)["id"]
    a, b, i = f"r:{r1}", f"r:{r2}", f"i:{i1}"
    first = client.post("/links", json={"a": a, "b": b, "label": "同一个困惑"}).json()
    second = client.post("/links", json={"a": b, "b": a, "label": "前后对照"}).json()
    assert first["id"] != second["id"] and first["status"] == "confirmed"
    # Repeating an identical relation (double click) does not duplicate it.
    assert client.post("/links", json={"a": a, "b": b, "label": "同一个困惑"}).json()["id"] == first["id"]
    cid = "e" * 32
    one = client.post("/links", json={"a": i, "b": a, "client_id": cid}).json()
    assert client.post("/links", json={"a": i, "b": a, "client_id": cid}).json()["id"] == one["id"]
    assert len(client.get("/links", params={"node": a}).json()) == 3
    renamed = client.patch("/links/" + first["id"], json={"label": "其实是同一件事"}).json()
    assert renamed["label"] == "其实是同一件事"
    assert client.delete("/links/" + one["id"]).is_success
    assert client.post("/links", json={"a": i, "b": a, "client_id": cid}).status_code == 410
    ignored = client.post("/links", json={"a": i, "b": b, "status": "ignored", "label": "x"}).json()
    assert ignored["status"] == "ignored" and ignored["label"] is None
    assert client.post("/links", json={"a": a, "b": a}).status_code == 422
    assert client.post("/links", json={"a": a, "b": "r:" + "0" * 32}).status_code == 404
    assert client.post("/links", json={"a": a, "b": "x:1"}).status_code == 422
    client.delete("/records/" + r2)
    assert len(client.get("/links", params={"node": a}).json()) == 0


def test_ideas_and_links_isolation(client, other):
    rid = add(client)
    a = idea(client, sources=[{"record_id": rid, "quote": "人工智能"}], client_id="f" * 32)
    url = "/ideas/" + a["id"]
    link = client.post("/links", json={"a": f"r:{rid}", "b": f"i:{a['id']}"}).json()
    assert other.get(url).status_code == 404
    assert other.patch(url, json={"version": a["version"], "content": "x"}).status_code == 404
    assert other.post(url + "/notes", json={"content": "x"}).status_code == 404
    assert other.delete(url).status_code == 404
    assert other.post("/ideas/search", json={}).json()["items"] == []
    assert other.post("/ideas", json={"content": "x", "sources": [{"record_id": rid, "quote": "人工智能"}]}).status_code == 404
    assert other.post("/links", json={"a": f"r:{rid}", "b": f"i:{a['id']}"}).status_code == 404
    assert other.get("/links", params={"node": f"r:{rid}"}).json() == []
    assert other.patch("/links/" + link["id"], json={"label": "x"}).status_code == 404
    assert other.delete("/links/" + link["id"]).status_code == 404
    # The same client id in another account is a different idea.
    assert idea(other, content="别人的", client_id="f" * 32)["id"] != a["id"]
    assert client.get(url).json()["content"] == a["content"]


def local_state(rid, rid2):
    return {
        "v": 1,
        "ideas": [
            {
                "id": "1" * 32,
                "text": "工具认知在变化",
                "sources": [
                    {"id": rid, "date": "2026-11-16", "quote": "人工智能"},
                    {"id": rid, "date": "2026-11-16", "quote": "", "gone": True},
                    {"id": "9" * 32, "date": "2026-01-01", "quote": "不存在"},
                ],
                "origins": [{"text": "模板问题", "ids": [rid]}],
                "created": 1766000000000,
            },
            {"id": "2" * 32, "text": "第二个点子", "sources": [], "origins": [], "created": 1766000001000},
            {"id": "bad"},
        ],
        "links": [
            {"key": f"{rid}:{rid2}", "status": "confirmed", "terms": ["人工智能"],
             "a": {"id": rid, "date": "", "quote": ""}, "b": {"id": rid2, "date": "", "quote": ""}, "updated": 1},
            {"key": f"{rid}:{'9' * 32}", "status": "ignored", "terms": [],
             "a": {"id": rid, "date": "", "quote": ""}, "b": {"id": "9" * 32, "date": "", "quote": ""}, "updated": 1},
        ],
        "observations": [
            {"key": f"{rid}:{rid2}", "original": "所选 2 条记录中……", "sources": [{"id": rid2, "date": "", "quote": "第二篇"}],
             "created": 1766000002000, "revisions": [{"text": "我自己的理解", "at": 1766000003000}, {"text": "后来又想到", "at": 1766000004000}]},
            {"key": "untouched", "original": "模板句", "sources": [], "created": 1, "revisions": []},
        ],
    }


def test_import_local_is_repeatable_and_never_revives(client):
    rid, rid2 = add(client), add(client, "第二篇日记", "2026-11-20")
    state = local_state(rid, rid2)
    r = client.post("/import/local", json=state).json()
    assert r["imported"] == {"ideas": 2, "links": 1, "observations": 1}
    assert r["skipped"] == {"invalid": 1, "record_missing": 1, "uncorrected": 1}
    assert r["sources_dropped"] == 2
    items = {i["content"]: i for i in client.post("/ideas/search", json={}).json()["items"]}
    first = client.get("/ideas/" + items["工具认知在变化"]["id"]).json()
    assert first["source"] == "explore" and [s["quote"] for s in first["sources"]] == ["人工智能"]
    assert first["created_at"].startswith("2025-12-17")
    obs = client.get("/ideas/" + items["我自己的理解"]["id"]).json()
    assert [n["content"] for n in obs["notes"]] == ["后来又想到"]
    # Repeat: nothing new.
    again = client.post("/import/local", json=state).json()
    assert again["imported"] == {"ideas": 0, "links": 0, "observations": 0}
    assert again["skipped"]["duplicate"] == 4
    # Deleted on the server: not brought back.
    client.delete("/ideas/" + items["第二个点子"]["id"])
    link = client.get("/links", params={"node": f"r:{rid}"}).json()[0]
    client.delete("/links/" + link["id"])
    third = client.post("/import/local", json=state).json()
    assert third["imported"] == {"ideas": 0, "links": 0, "observations": 0}
    assert third["skipped"]["deleted"] == 2
    assert len(client.post("/ideas/search", json={}).json()["items"]) == 2
    assert client.post("/import/local", json={"v": 2}).status_code == 422


def test_import_isolation(client, other):
    rid, rid2 = add(client), add(client, "第二篇日记", "2026-11-20")
    r = other.post("/import/local", json=local_state(rid, rid2)).json()
    assert r["imported"]["links"] == 0 and r["sources_dropped"] == 4
    assert client.post("/ideas/search", json={}).json()["items"] == []
    assert text
