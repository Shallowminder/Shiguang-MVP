def test_flow(client):
    c = client
    data = {"content": "  我在看第一场雪。\n", "record_date": "2026-12-15"}
    r = c.post("/records", json=data).json()
    url = "/records/" + r["id"]
    assert c.get(url).json()["record"]["content"] == data["content"]
    assert c.post("/logout").status_code == 200
    assert c.get(url).status_code == 401
    assert c.post("/login", json=c.credentials).status_code == 200
    assert c.get("/records").json()[0]["id"] == r["id"]
    assert (
        c.put(url, json=dict(data, content="雪停了", version=r["version"])).json()[
            "content"
        ]
        == "雪停了"
    )
    assert c.put(url, json=dict(data, version=r["version"])).status_code == 409
    assert c.delete(url).status_code == 200
    assert c.get(url).status_code == 404
