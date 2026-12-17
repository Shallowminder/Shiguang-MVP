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
    with page.expect_response(lambda r: r.url.endswith("/retry")) as retry:
        button("重新处理").click()
    assert retry.value.ok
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
