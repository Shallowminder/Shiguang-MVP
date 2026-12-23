"""Real DeepSeek usage. Run explicitly with --live against local Next."""

import sys, time, uuid, secrets
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from sqlalchemy import text

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
from app.db import engine

base = "http://127.0.0.1:3000"
name = "qa2_" + uuid.uuid4().hex
password = secrets.token_hex(12)
original = "今天和朋友在星河影院看电影，我很开心。晚上去公园打网球。我计划明年学习人工智能。收到心仪大学的录取通知书，激动得一夜没睡。"
change = "星河影院观影体验其实很失望"
edited = "周末独自在海边散步，心情平静。我计划下个月学习绘画。"
owner = None
start = time.monotonic()


def log(*args):
    print(round(time.monotonic() - start, 2), *args, flush=True)


def sql(query, **kw):
    with engine.connect() as c:
        return c.execute(text(query), kw).all()


def cleanup():
    if owner:
        with engine.begin() as c:
            assert (
                c.execute(
                    text("delete from users where id=:id and name=:name returning id"),
                    dict(id=owner, name=name),
                ).scalar_one()
                == owner
            )
            for table in [
                "sessions",
                "records",
                "extracted_facts",
                "feedback",
                "record_embeddings",
            ]:
                assert (
                    c.execute(
                        text(f"select count(*) from {table} where user_id=:id"),
                        dict(id=owner),
                    ).scalar()
                    == 0
                )
        log("CLEAN scoped account and children", name)


def run(p):
    global owner
    browser = p.chromium.launch()
    ctx = browser.new_context()
    page = ctx.new_page()
    expect.set_options(timeout=15000)
    page.set_default_timeout(20000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def observe(r):
        if "/api/" in r.url:
            log(r.request.method, r.url, r.status)
            if not r.url.startswith(base + "/api/"):
                errors.append("wrong origin")

    page.on("response", observe)

    def btn(s):
        return page.get_by_role("button", name=s, exact=True)

    def link(s):
        page.get_by_role("link", name=s, exact=True).click()

    def api(path, status=200, data=None, method="GET"):
        r = ctx.request.fetch(
            base + "/api" + path,
            method=method,
            headers={"X-Journal": "1"},
            data=data,
            timeout=180000,
        )
        log(method, path, r.status)
        assert r.status == status
        return r.json()

    def click(s, suffix, method="POST", status=200, loc=None):
        with page.expect_response(
            lambda r: r.url == base + "/api" + suffix and r.request.method == method,
            timeout=180000,
        ) as response:
            (loc or btn(s)).click()
        assert response.value.status == status
        return None if suffix in ("/register","/login") else response.value.json()

    def fill(pw=password):
        page.locator("[name=name]").fill(name)
        page.locator("[name=password]").fill(pw)

    def logout():
        btn("账号菜单").click()
        page.get_by_title("退出登录").click()
        expect(btn("登录")).to_be_visible()
        api("/me", 401)

    def login():
        fill()
        click("登录", "/login")
        expect(page.get_by_label("记录正文")).to_be_visible()

    def ready():
        for _ in range(180):
            d = api(path)
            state = d["record"]["processing_status"]
            if state != "pending":
                log(
                    "processing",
                    state,
                    d["record"]["indexed_model"],
                    [
                        (f["provider"], f["fact_type"], f["source_quote"])
                        for f in d["facts"]
                    ],
                )
                return d
            page.wait_for_timeout(1500)
        raise TimeoutError("processing")

    def openrow():
        page.locator(".row").first.click()
        expect(page.locator("article")).to_be_visible()

    page.goto(base)
    log(
        "Chromium",
        browser.version,
        sql("select version(),extversion from pg_extension where extname='vector'"),
    )
    assert api("/mode") == {"provider": "deepseek"}
    assert not sql("select id from users where name=:n", n=name)
    btn("第一次来？创建账号").click()
    fill()
    log("registering", name)
    click("注册并开始记录", "/register")
    owner = sql("select id from users where name=:n", n=name)[0][0]
    assert api("/me")["name"] == name and api("/records") == []
    log("PASS T1 register", name)
    logout()
    fill(password + "x")
    click("登录", "/login", status=401)
    expect(page.locator("p[role=alert]")).to_contain_text("用户名或密码错误")
    login()
    log("PASS T2 logout wrong password recovery")
    api("/records", 422, dict(content="  ", record_date="2026-11-16"), "POST")
    assert api("/records") == []
    log("PASS T3 invalid entry")
    page.get_by_label("记录正文").fill(original)
    page.get_by_label("记录日期").fill("2026-11-16")
    saved = click("保存记录", "/records")
    rid = saved["id"]
    path = "/records/" + rid
    assert saved["user_id"] == owner
    expect(page.locator("article")).to_have_text(original)
    expect(page.get_by_text("原文已保存，正在整理…")).to_be_visible()
    log("PASS T4 create pending")
    d = ready()
    fs = d["facts"]
    assert d["record"]["content"] == original
    assert d["record"]["processing_status"] == "ready" and len(fs) >= 3
    assert all(
        f["provider"] == "deepseek"
        and f["confirmation_status"] == "pending"
        and f["source_quote"] in original
        for f in fs
    )
    expect(page.locator("dialog .fact")).to_have_count(len(fs))
    log("PASS T5 extraction")
    i = next((j for j, f in enumerate(fs) if "开心" in f["source_quote"]), 0)
    choices = [i] + [j for j in range(len(fs)) if j != i][:2]
    wanted = {}
    for j, action, label, state in zip(
        choices,
        ["修改", "确认", "拒绝"],
        ["你已修正", "已确认", "已拒绝"],
        ["confirmed", "confirmed", "rejected"],
    ):
        f = fs[j]
        box = page.locator("dialog .fact").nth(j)
        expect(box.locator("blockquote")).to_contain_text(f["source_quote"])
        loc = box.get_by_role("button", name=action, exact=True)
        if action == "修改":
            loc.click()
            page.get_by_label("修改后的记忆").fill(change)
            loc = btn("保存修改")
        result = click("", path + "/facts/" + f["id"], "PATCH", loc=loc)
        expect(box).to_contain_text(label)
        wanted[f["id"]] = (
            state,
            change if j == i else f["fact_content"],
            f["source_quote"],
            j == i,
        )
    log("PASS T6 review", wanted)

    def verify():
        detail = api(path)
        assert (
            detail["record"]["content"] == original
            and detail["record"]["record_date"] == "2026-11-16"
        )
        got = {
            f["id"]: (
                f["confirmation_status"],
                f["fact_content"],
                f["source_quote"],
                f["user_corrected"],
            )
            for f in detail["facts"]
        }
        assert all(got[k] == v for k, v in wanted.items())
        for label in [change, "你已修正", "已确认", "已拒绝"]:
            expect(page.get_by_role("dialog")).to_contain_text(label)

    btn("关闭").click()
    link("我的记录")
    page.reload()
    openrow()
    verify()
    btn("关闭").click()
    logout()
    login()
    link("我的记录")
    openrow()
    verify()
    log("PASS T7 refresh + re-login")
    retry = click("重新处理", path + "/retry")
    assert retry["version"] != saved["version"]
    d = ready()
    assert d["record"]["processing_status"] == "ready"
    expect(page.get_by_text("请核对以下理解", exact=False)).to_be_visible()
    verify()
    log("PASS T8 retry")
    params = dict(u=owner, r=rid)
    rows = sql(
        """select f.id,f.confirmation_status,f.fact_content,f.source_quote,b.action,r.content
    from records r join extracted_facts f on r.id=f.record_id and r.user_id=f.user_id
    join feedback b on b.record_id=r.id and b.user_id=r.user_id and b.target=f.id
    where r.user_id=:u and r.id=:r""",
        **params,
    )
    vectors = sql(
        "select model,vector_dims(embedding) from record_embeddings where user_id=:u and record_id=:r",
        **params,
    )
    log("SQL", rows, vectors)
    assert len(rows) == 3 and {r[0] for r in rows} == set(wanted)
    for k, state, value, quote, action, raw in rows:
        assert (
            (state, value, quote) == wanted[k][:3]
            and action == ("corrected" if wanted[k][3] else state)
            and raw == original
            and quote in raw
        )
    assert vectors == [("BAAI/bge-m3", 1024)]
    log("PASS T9 SQL")
    btn("关闭").click()
    link("我的记忆")
    page.get_by_role("button", name="检索", exact=True).click()
    for mode, q in [
        ("keyword", "很失望"),
        ("semantic", "升学方面有什么好消息？"),
        ("hybrid", "星河影院"),
    ]:
        page.get_by_label("搜索模式").select_option(mode)
        page.get_by_label("搜索内容").fill(q)
        hits = click("搜索", "/search")
        log(mode, hits)
        assert not hits["degraded"] and hits["results"][0]["id"] == rid
        expect(page.locator(".source").first).to_contain_text(original)
        if mode == "keyword":
            expect(page.locator(".memory-correction").first).to_contain_text(change)
        if mode == "semantic":
            assert hits["results"][0]["similarity"] > 0
        log("PASS", mode)
    link("记忆对话")
    page.get_by_label("你的问题").fill(
        "星河影院看电影的心情如何？请分别引用原文和我修正后的记忆，说明两者区别。"
    )
    with page.expect_response(
        lambda r: r.url == base + "/api/chat", timeout=180000
    ) as res:
        btn("发送问题").click()
        expect(
            page.get_by_role("status").filter(has_text="正在查找原文")
        ).to_be_visible()
        expect(page.get_by_label("你的问题")).to_be_disabled()
    answer = res.value.json()
    log("chat", answer)
    expect(page.get_by_label("你的问题")).to_be_enabled()
    log("PASS T13 loading")
    sources = answer["sources"]
    chatok = (
        answer["provider"] == "deepseek"
        and bool(answer["interpretation"])
        and any(
            s.get("fact_id") == fs[i]["id"] and s["quote"] == change for s in sources
        )
        and any(
            s["source_type"] == "record" and s["quote"] in original for s in sources
        )
        and all(s["id"] == rid for s in sources)
    )
    if sources:
        page.locator(".source").first.click()
        expect(page.locator("article")).to_have_text(original)
        verify()
        btn("关闭").click()
    log("PASS" if chatok else "FAIL", "T14 dual citations")
    link("我的记录")
    openrow()
    btn("编辑原文").click()
    page.locator("dialog textarea").fill(edited)
    updated = click("保存修改", path, "PUT")
    assert updated["version"] != retry["version"]
    expect(page.locator("article")).to_have_text(edited)
    api(
        path,
        409,
        dict(content=original, record_date="2026-11-16", version=retry["version"]),
        "PUT",
    )
    after = ready()
    assert after["record"]["processing_status"] == "ready" and after["facts"]
    assert all(
        f["id"] not in wanted and f["source_quote"] in edited for f in after["facts"]
    )
    assert not sql(
        "select id from feedback where user_id=:u and record_id=:r", **params
    )
    assert sql("select content from records where user_id=:u and id=:r", **params) == [
        (edited,)
    ]
    page.reload()
    openrow()
    expect(page.locator("article")).to_have_text(edited)
    expect(page.get_by_role("dialog")).not_to_contain_text(change)
    log("PASS T15 edit + conflict + reload")
    assert not errors, errors
    assert chatok
    browser.close()


if __name__ == "__main__":
    if not __debug__ or sys.argv[1:] != ["--live"]:
        raise SystemExit("Requires --live (paid calls)")
    try:
        with sync_playwright() as p:
            run(p)
    finally:
        cleanup()
