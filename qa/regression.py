"""Run from project root with a Next UI on 3000. Only synthetic records."""

import os
import socket
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from app.db import engine


def isolated():
    name = "slowly_test_" + uuid.uuid4().hex
    env = dict(
        os.environ,
        DATABASE_URL=engine.url.set(database=name).render_as_string(
            hide_password=False
        ),
        EMBEDDING_MODEL="off",
        AI_PROVIDER="mock",
        COOKIE_SECURE="false",
        DEEPSEEK_API_KEY="",
        PYTHONUTF8="1",
    )
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as db:
        db.exec_driver_sql(f"CREATE DATABASE {name}")
        try:
            for args in (
                ["-m", "alembic", "upgrade", "head"],
                [str(Path(__file__).resolve()), name],
            ):
                subprocess.run(
                    [sys.executable, *args], cwd=ROOT / "backend", env=env, check=True
                )
        finally:
            db.exec_driver_sql(f"DROP DATABASE {name}")
            print("Dropped", name)


def run(p, api):
    from playwright.sync_api import expect
    from sqlalchemy import text

    expect.set_options(timeout=12000)
    browser = p.chromium.launch()
    print("Chromium", browser.version)
    ctx = browser.new_context(service_workers="block")

    def proxy(route):
        path = route.request.url.split("/api/", 1)[1]
        route.fulfill(response=route.fetch(url=api + "/" + path, max_redirects=0))

    ctx.route("**/api/**", proxy)
    if os.getenv("QA_WORKSPACE_ONLY") == "1":
        from workspace_flow import exercise_workspace
        exercise_workspace(ctx)
        browser.close()
        return
    from journal_flow import exercise
    if os.getenv("QA_JOURNAL_ONLY") == "1":
        exercise(ctx)
        browser.close()
        return
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(12000)

    def button(s):
        return page.get_by_role("button", name=s, exact=True)

    def link(s):
        page.get_by_role("link", name=s, exact=True).click()

    def login(register=False):
        if register:
            button("第一次来？创建账号").click()
        page.locator("[name=name]").fill(name)
        page.locator("[name=password]").fill("only-test-" + name)
        button("注册并开始记录" if register else "登录").click()
        expect(page.get_by_label("记录正文")).to_be_visible()

    def fact(word):
        return page.locator("dialog .fact").filter(
            has_text="原文依据：「" + word + "」"
        )

    def call(path, data=None, method=None, status=200):
        resp = ctx.request.fetch(
            api + path,
            method=method or ("GET" if data is None else "POST"),
            data=data,
            headers={"X-Journal": "1"},
        )
        assert resp.status == status, (path, resp.status, resp.text())
        return resp.json()

    name = "qa" + uuid.uuid4().hex[:10]
    original = "今天和朋友看电影，我很开心。随后读书，学习算法。"
    change = "观影体验很不好"
    page.goto("http://127.0.0.1:3000")
    login(True)
    page.get_by_label("记录正文").fill(original)
    page.get_by_label("记录日期").fill("2026-11-16")
    with page.expect_response(
        lambda r: r.url.endswith("/api/records") and r.request.method == "POST"
    ) as saved:
        button("保存记录").click()
    path = "/records/" + saved.value.json()["id"]
    expect(page.locator("article")).to_have_text(original)
    expect(fact("开心")).to_contain_text("待确认")

    def facts():
        detail = call(path)
        assert detail["record"]["content"] == original
        assert detail["record"]["record_date"] == "2026-11-16"
        assert all(x["source_quote"] in original for x in detail["facts"])
        return {x["source_quote"]: x for x in detail["facts"]}

    initial = facts()
    assert all(x["confirmation_status"] == "pending" for x in initial.values())
    fid = initial["开心"]["id"]
    print("PASS E1 save and extract", list(initial))
    for word, action, label in [("读书", "确认", "已确认"), ("算法", "拒绝", "已拒绝")]:
        fact(word).get_by_role("button", name=action, exact=True).click()
        expect(fact(word)).to_contain_text(label)
    print("PASS E2 confirm/reject")
    fact("开心").get_by_role("button", name="修改").click()
    page.get_by_label("修改后的记忆").fill(change)
    button("保存修改").click()
    expect(fact("开心")).to_contain_text("你已修正")
    expect(fact("开心")).to_contain_text(change)
    print("PASS E3 correct")
    button("关闭").click()
    recent = page.locator(".recent-list button").first
    expect(recent).to_contain_text(original)
    recent.click()
    expect(page.locator("article")).to_have_text(original)
    button("关闭").click()
    button("折叠侧边栏").click()
    expect(recent).not_to_be_visible()
    page.reload()
    button("展开侧边栏").click()
    expect(recent).to_be_visible()
    button("账号菜单").click()
    button("个人资料").click()
    expect(page.get_by_role("dialog")).to_contain_text(name)
    button("关闭").click()
    button("账号菜单").click()
    button("设置").click()
    page.get_by_role("checkbox").uncheck()
    button("关闭").click()
    page.reload()
    button("账号菜单").click()
    expect(recent).not_to_be_visible()
    button("设置").click()
    page.get_by_role("checkbox").check()
    button("关闭").click()
    expect(recent).to_be_visible()
    page.set_viewport_size({"width":390,"height":844})
    button("打开侧边栏").click()
    expect(recent).to_be_visible()
    link("我的记录")
    expect(page.locator(".row").first).to_be_visible()
    expect(recent).not_to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    button("打开侧边栏").click()
    link("写下记录")
    expect(page.get_by_label("记录正文")).to_be_visible()
    page.set_viewport_size({"width":1280,"height":800})
    print("PASS sidebar navigation, preferences, mobile drawer")
    button("账号菜单").click()
    page.get_by_title("退出登录").click()
    expect(button("登录")).to_be_visible()
    page.reload()
    login()
    link("我的记录")
    page.locator(".row").first.click()
    expect(fact("开心")).to_contain_text(change)
    expect(page.locator("article")).to_have_text(original)
    print("PASS E4 login again")
    # 重新处理必须先经二次确认：取消时零次 POST /retry；确认时保留原有验收断言。
    retry_posts = []
    page.on(
        "request",
        lambda r: retry_posts.append(r.url)
        if r.url.endswith("/retry") and r.method == "POST"
        else None,
    )
    page.once("dialog", lambda d: d.dismiss())
    button("重新处理").click()
    page.wait_for_timeout(400)
    assert not retry_posts, retry_posts
    page.once("dialog", lambda d: d.accept())
    with page.expect_response(lambda r: r.url.endswith("/retry")) as retry:
        button("重新处理").click()
    assert retry.value.ok
    assert len(retry_posts) == 1, retry_posts
    for _ in range(50):
        if call(path)["record"]["processing_status"] == "ready":
            break
        time.sleep(0.1)
    else:
        raise AssertionError("retry timeout")
    current = facts()
    for word, state in [
        ("开心", "confirmed"),
        ("读书", "confirmed"),
        ("算法", "rejected"),
    ]:
        assert (
            current[word]["id"] == initial[word]["id"]
            and current[word]["confirmation_status"] == state
        )
    assert (
        current["开心"]["user_corrected"] and current["开心"]["fact_content"] == change
    )
    with engine.connect() as db:
        rows = db.execute(
            text("""SELECT r.content,f.fact_content,f.source_quote,b.action
          FROM records r JOIN extracted_facts f ON f.record_id=r.id AND f.user_id=r.user_id
          JOIN feedback b ON b.target=f.id AND b.user_id=r.user_id AND b.record_id=r.id
          WHERE r.id=:rid AND f.id=:fid"""),
            dict(rid=path.split("/")[-1], fid=fid),
        ).all()
        assert rows == [(original, change, "开心", "corrected")], rows
    print("PASS E5 retry + SQL", rows)
    button("关闭").click()
    link("我的记忆")
    page.get_by_role("button", name="检索", exact=True).click()
    page.get_by_label("搜索模式").select_option("keyword")
    page.get_by_label("搜索内容").fill("很不好")
    button("搜索").click()
    expect(page.locator(".memory-correction")).to_contain_text(change)
    expect(page.locator(".source")).to_contain_text(original)
    print("PASS E6 keyword")
    link("记忆对话")
    page.get_by_label("你的问题").fill("朋友、电影")
    button("发送问题").click()
    citation = page.locator(".memory-citation").filter(has_text=change)
    expect(citation).to_contain_text("原文依据：「开心」")
    expect(page.locator(".source").filter(has_text=original)).to_be_visible()
    citation.click()
    expect(page.locator("article")).to_have_text(original)
    expect(fact("开心")).to_contain_text(change)
    print("PASS E7 chat and reopen")
    other = call("/records", dict(content="我今天很开心。", record_date="2026-11-15"))[
        "id"
    ]
    call("/records/" + other + "/facts/" + fid, dict(status="rejected"), "PATCH", 404)
    assert facts()["开心"]["confirmation_status"] == "confirmed"
    print("PASS A1 wrong parent")
    target = path + "/facts/" + fid
    call(target, dict(status="confirmed", content="   "), "PATCH", 422)
    assert facts()["开心"]["fact_content"] == change
    print("PASS A2 blank edit")
    call(target, dict(status="rejected"), "PATCH")
    for mode in ["keyword", "hybrid"]:
        assert not call("/search", dict(q="很不好", mode=mode))["results"]
    assert all(
        s["quote"] != change for s in call("/chat", dict(q="朋友、电影"))["sources"]
    )
    assert facts()["开心"]["confirmation_status"] == "rejected"
    assert not errors, errors
    print("PASS A3 withdrawn correction")
    page.goto("http://127.0.0.1:3000/")
    body = page.get_by_label("记录正文")
    date = page.get_by_label("记录日期")
    expect(body).to_be_enabled()
    now = date.input_value()
    sample = "沿海散步，今天很开心。"
    body.fill(sample)
    button("昨天").click()
    yesterday = date.input_value()
    assert yesterday != now
    page.route("**/api/records", lambda r: r.abort(), times=1)
    button("保存记录").click()
    expect(page.locator(".compose [role=alert]")).to_contain_text("输入已保留")
    page.reload()
    expect(body).to_have_value(sample)
    expect(date).to_have_value(yesterday)
    print("PASS P1 offline, refresh and draft date")

    def logout():
        button("账号菜单").click()
        page.get_by_title("退出登录").click()
        expect(button("登录")).to_be_visible()

    second = ctx.new_page()
    second.goto("http://127.0.0.1:3000/")
    expect(second.get_by_label("记录正文")).to_have_value(sample)
    logout()
    expect(second.get_by_role("button", name="登录", exact=True)).to_be_visible()
    second.close()
    previous = name
    name = "qa" + uuid.uuid4().hex[:10]
    login(True)
    expect(body).to_be_enabled()
    expect(body).to_have_value("")
    logout()
    name = previous
    login()
    expect(body).to_have_value(sample)
    button("今天").click()
    print("PASS P2 separate account drafts")

    def inspect(view):
        for width in (390, 1366):
            page.set_viewport_size({"width": width, "height": 844})
            # Let the desktop sidebar finish switching into a mobile drawer.
            page.wait_for_timeout(500)
            if os.getenv("QA_CAPTURES"):
                page.screenshot(path=Path(os.environ["QA_CAPTURES"]) / f"{view}-{width}.png")
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), (
                view, width, page.evaluate("""Array.from(document.querySelectorAll('main *'))
                .filter(x=>x.getBoundingClientRect().right>innerWidth)
                .map(x=>[x.tagName,x.className,x.getBoundingClientRect().right]).slice(0,12)""")
            )

    inspect("home")

    def lost_response(route):
        assert route.request.method == "POST"
        assert route.fetch(url=api + "/records", max_redirects=0).ok
        route.abort()

    before = len(call("/records"))
    page.route("**/api/records", lost_response, times=1)
    body.press("Control+Enter")
    expect(page.locator(".compose [role=alert]")).to_contain_text("输入已保留")
    assert len(call("/records")) == before + 1
    page.reload()
    expect(body).to_have_value(sample)
    button("保存记录").click()
    expect(page.locator("article")).to_have_text(sample)
    expect(fact("开心")).to_contain_text("待确认")
    assert len(call("/records")) == before + 1
    button("关闭").click()
    page.reload()
    expect(body).to_be_enabled()
    expect(body).to_have_value("")
    print("PASS P3 lost response, retry once and clear")

    link("我的记录")
    page.get_by_label("搜索原文").fill("沿海")
    page.get_by_label("结束日期").fill(yesterday)
    expect(page.locator(".quiet")).to_contain_text("没有匹配")
    button("清除日期").click()
    expect(page.locator(".timeline .row")).to_have_count(1)
    button("日历").click()
    page.locator(".marked").click()
    expect(page.locator(".timeline .row")).to_have_text(sample)
    inspect("calendar")
    page.locator(".timeline .row").click()
    expect(page.locator("article")).to_have_text(sample)
    button("关闭").click()
    expect(page.get_by_label("搜索原文")).to_have_value("沿海")
    expect(page.locator(".marked[aria-pressed=true]")).to_have_count(1)
    print("PASS P4 timeline, dates, calendar and return")

    link("我的记忆")
    page.get_by_label("查找记忆或原文依据").fill("开心")
    items = page.locator(".memory-item")
    expect(items).to_have_count(2)
    inspect("shelf")
    items.first.get_by_role("button", name="修改", exact=True).click()
    page.get_by_label("修改后的记忆").fill("沿海让我放松")
    button("保存修改").click()
    expect(fact("开心")).to_contain_text("沿海让我放松")
    button("关闭").click()
    button("我修正的").click()
    expect(items).to_contain_text("沿海让我放松")
    button("拒绝").click()
    expect(page.locator(".quiet")).to_be_visible()
    button("已拒绝").click()
    items.filter(has_text="沿海让我放松").get_by_text("恢复待确认").click()
    expect(items).to_have_count(1)
    button("待确认").click()
    expect(items).to_have_count(2)
    for remaining in (1, 0):
        items.first.get_by_role("button", name="确认", exact=True).click()
        expect(page.locator(".shelf [role=status]")).to_have_count(0)
        expect(items).to_have_count(remaining)
    button("已确认").click()
    expect(items).to_have_count(2)
    print("PASS P5 memory shelf, correction, rejection, restoration and confirmation")
    button("回望").click()
    expect(page.locator(".quiet")).to_contain_text("至少需要")
    page.get_by_label("记忆类别").select_option("emotion")
    expect(page.locator(".pair .memory-item")).to_have_count(2)
    expect(items.filter(has_text="沿海让我放松")).to_contain_text(now)
    inspect("compare")
    items.filter(has_text="沿海让我放松").get_by_text("查看原文").click()
    expect(page.locator("article")).to_have_text(sample)
    button("关闭").click()
    print("PASS P6 sourced comparison and insufficient evidence")
    link("记忆对话")
    page.route("**/api/chat", lambda r: r.abort(), times=1)
    page.get_by_label("你的问题").fill("沿海")
    button("发送问题").click()
    expect(page.get_by_label("你的问题")).to_have_value("沿海")
    button("重试").click()
    expect(page.locator(".source").first).to_be_visible()
    inspect("chat")
    page.locator(".evidence summary").click()
    expect(page.locator(".source").first).not_to_be_visible()
    print("PASS P7 chat retry and evidence toggle")
    link("写下记录")
    expect(body).to_be_enabled()
    body.fill("共同起点")
    second = ctx.new_page()
    second.goto("http://127.0.0.1:3000/")
    other_body = second.get_by_label("记录正文")
    expect(other_body).to_have_value("共同起点")
    body.fill("在一个窗口写下的内容")
    other_body.fill("另一个窗口保留的想法")
    second.close()
    page.reload()
    expect(body).to_have_value("另一个窗口保留的想法")
    page.get_by_label("切换草稿").select_option(index=1)
    expect(body).to_have_value("在一个窗口写下的内容")
    print("PASS P8 concurrent browser drafts, tab logout sync")
    page.evaluate("""() => {
      window.originalSet = Storage.prototype.setItem;
      Storage.prototype.setItem = () => { throw new DOMException('QuotaExceededError') };
    }""")
    body.fill("空间不足时保留编辑内容")
    expect(page.locator(".draft-line")).to_contain_text("无法保存草稿")
    expect(body).to_have_value("空间不足时保留编辑内容")
    page.evaluate("() => { Storage.prototype.setItem = window.originalSet; }")
    body.fill("空间恢复后继续编辑")
    page.reload()
    expect(body).to_have_value("空间恢复后继续编辑")
    expect(page.get_by_label("切换草稿").locator("option")).to_have_count(2)
    print("PASS P9 storage failure and recovery")
    assert not errors, errors
    page.close()
    ctx.clear_cookies()
    from tests.browser_flow import run as original_flow
    exercise(ctx)
    ctx.clear_cookies()
    original_flow(ctx.new_page())
    browser.close()


def worker():
    import uvicorn
    from playwright.sync_api import sync_playwright
    from app.main import app

    assert engine.url.database == sys.argv[1] and sys.argv[1].startswith("slowly_test_")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        server = uvicorn.Server(uvicorn.Config(app, log_level="warning"))
        thread = threading.Thread(
            target=server.run, kwargs={"sockets": [sock]}, daemon=True
        )
        thread.start()
        try:
            with sync_playwright() as p:
                run(p, "http://127.0.0.1:" + str(sock.getsockname()[1]))
        finally:
            server.should_exit = True
            thread.join(5)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions required")
    isolated() if len(sys.argv) == 1 else worker()
