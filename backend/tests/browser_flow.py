"""Exercise a running local Next + FastAPI stack with a synthetic account."""

import os
import uuid

from playwright.sync_api import expect, sync_playwright


def run(page):
    page.set_default_timeout(120000)
    expect.set_options(timeout=120000)
    page.goto("http://127.0.0.1:3000")
    name = "演示" + uuid.uuid4().hex[:9]

    def button(label):
        return page.get_by_role("button", name=label, exact=True)

    def link(label):
        return page.get_by_role("link", name=label, exact=True)

    def credentials():
        page.locator("[name=name]").fill(name)
        page.locator("[name=password]").fill("only-test-" + name)

    button("第一次来？创建账号").click()
    credentials()
    button("注册并开始记录").click()
    expect(page.get_by_role("heading", name="此刻，想记下什么？")).to_be_visible()
    page.get_by_label("记录正文").fill(
        "最近我开始对人工智能产生很大兴趣。以前我觉得自己应该沿着会计专业继续发展。"
    )
    page.get_by_label("记录日期").fill("2026-11-16")
    button("保存记录").click()
    expect(page.locator("article")).to_contain_text("开始对人工智能")
    expect(page.get_by_text("请核对以下理解", exact=False)).to_be_visible()
    button("修改").first.click()
    page.get_by_label("修改后的记忆").fill("跨领域探索")
    button("保存修改").click()
    expect(page.get_by_text("跨领域探索")).to_be_visible()
    expect(page.get_by_text("你已修正")).to_be_visible()
    button("关闭").click()
    expect(page.locator(".recent-list button").first).to_be_visible()
    if os.getenv("CAPTURE"):
        page.screenshot(path="/tmp/desktop.png")
    print("PASS register, save, processing, correction", flush=True)
    link("我的记忆").click()
    page.get_by_role("button", name="检索", exact=True).click()
    page.get_by_label("搜索内容").fill("人工智能")
    button("搜索").click()
    expect(page.locator(".source").first).to_contain_text("2026-11-16")
    link("记忆对话").click()
    button("我最早是什么时候开始对 AI 感兴趣的？").click()
    expect(page.locator(".source").first).to_contain_text("人工智能")
    button("有帮助").click()
    expect(page.get_by_text("已收到反馈")).to_be_visible()
    print("PASS search, chat, quote, feedback", flush=True)
    page.set_viewport_size({"width": 390, "height": 844})
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    button("打开侧边栏").click()
    link("写下记录").click()
    expect(page.get_by_label("记录正文")).to_be_visible()
    button("打开侧边栏").click()
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    if os.getenv("CAPTURE"):
        page.screenshot(path="/tmp/mobile.png")
    button("账号菜单").click()
    page.get_by_title("退出登录").click()
    credentials()
    button("登录").click()
    button("打开侧边栏").click()
    link("我的记录").click()
    page.locator(".row").first.click()
    button("编辑原文").click()
    page.locator("dialog textarea").fill("今天在学算法。")
    button("保存修改").click()
    expect(page.locator("article")).to_have_text("今天在学算法。")
    page.once("dialog", lambda dialog: dialog.accept())
    button("删除").click()
    expect(page.locator("main").get_by_text("写下的第一条记录", exact=False)).to_be_visible()
    print("PASS mobile, logout, login, timeline, edit, delete", flush=True)


if __name__ == "__main__":
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=os.getenv("CHROMIUM_PATH") or None,
            args=["--no-zygote", "--single-process", "--disable-gpu"]
            if os.getenv("CHROMIUM_PATH")
            else [],
        )
        page = browser.new_page(viewport={"width": 1366, "height": 900})
        page.on("pageerror", lambda e: print("PAGE ERROR", e, flush=True))
        try:
            run(page)
        finally:
            browser.close()
