"""Offline only in a fresh browser context. No provider call."""

import live
from playwright.sync_api import sync_playwright, expect


def test():
    with sync_playwright() as p:
        b = p.chromium.launch()
        c = b.new_context()
        r = c.request.post(
            live.base + "/api/register",
            headers={"X-Journal": "1"},
            data={"name": live.name, "password": live.password},
        )
        assert r.status == 200
        live.owner = live.sql("select id from users where name=:n", n=live.name)[0][0]
        page = c.new_page()
        page.on("requestfailed", lambda r: live.log(r.method, r.url, r.failure))
        page.goto(live.base)
        draft = page.get_by_label("记录正文")
        draft.fill("断网测试，不能丢失这段草稿。")
        save = page.get_by_role("button", name="保存记录", exact=True)
        c.set_offline(True)
        try:
            save.click()
            alert = page.locator("p[role=alert]")
            expect(alert).to_be_visible()
            live.log("offline alert", alert.inner_text())
            expect(draft).to_have_value("断网测试，不能丢失这段草稿。")
            expect(save).to_be_enabled()
            live.log("PASS T16 draft retained, button enabled")
        finally:
            c.set_offline(False)
        assert c.request.get(live.base + "/api/records").json() == []
        page.get_by_role("link", name="我的记忆").click()
        page.get_by_role("button", name="检索", exact=True).click()
        page.get_by_label("搜索模式").select_option("keyword")
        page.get_by_label("搜索内容").fill("断网测试")
        with page.expect_response(live.base + "/api/search") as res:
            page.get_by_role("button", name="搜索", exact=True).click()
        assert res.value.status == 200
        expect(page.get_by_text("没有找到相关记录")).to_be_visible()
        live.log("PASS T17 network restored, no records, search 200")
        b.close()


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError()
    try:
        test()
    finally:
        live.cleanup()
