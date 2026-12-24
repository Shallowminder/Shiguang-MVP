"""Run with QA_WORKSPACE_ONLY=1 via qa/regression.py, using its isolated DB."""

import os
from pathlib import Path
from uuid import uuid4

from playwright.sync_api import expect


def exercise_workspace(ctx):
    page = ctx.new_page()
    page.set_default_timeout(7000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    auth_checks = []
    login_screen = True

    def console(message):
        if message.type != "error":
            return
        url = message.location.get("url", "")
        # /me is the existing sign-in probe. Do not ignore 401s after sign-in.
        if login_screen and url.endswith("/api/me") and "401" in message.text:
            auth_checks.append(url)
            return
        errors.append((url, message.text))

    page.on("console", console)

    def btn(s):
        return page.get_by_role("button", name=s, exact=True)

    def tab(s):
        page.get_by_role("tab", name=s, exact=True).click()

    def size(w, h=850):
        page.set_viewport_size({"width": w, "height": h})
        page.wait_for_timeout(340)
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), w

    def capture(s):
        if os.getenv("QA_CAPTURES"):
            page.screenshot(path=Path(os.environ["QA_CAPTURES"]) / (s + ".png"))

    page.goto("http://127.0.0.1:3000/")
    btn("第一次来？创建账号").click()
    page.locator("[name=name]").fill("workspace" + uuid4().hex[:8])
    page.locator("[name=password]").fill(uuid4().hex)
    btn("注册并开始记录").click()
    area = page.get_by_label("记录正文", exact=True)
    expect(area).to_be_enabled()
    login_screen = False
    print("Anonymous /api/me 401 probes:", len(auth_checks))
    panel = page.locator(".compose .inspector")
    for width in (1920, 1440, 1280, 1152):
        size(width)
        left = page.locator("#journal-sidebar").bounding_box()
        right = panel.bounding_box()
        center = area.bounding_box()
        assert 220 <= left["width"] <= 250 and 270 <= right["width"] <= 310
        assert center["x"] >= left["width"] and center["width"] > 520
        assert center["x"] + center["width"] <= right["x"]
    size(1440, 900)
    capture("workspace")
    text = "# 雨后\n\n在小路上走了一会儿。 #散步\n\n```\n## 示例\n```\n"
    text += "沿着河岸，天色渐暗。\n" * 50
    text += "## **转角**\n一盏灯。\n\n## 转角\n" + "往家走。\n" * 30
    area.fill(text)
    area.evaluate("e=>{window.qaEditor=e;e.setSelectionRange(3,4)}")
    btn("地点").click()
    page.get_by_label("地点名称").fill("河畔")
    btn("添加").click()
    tab("标签")
    expect(panel.get_by_role("tabpanel", name="标签")).to_contain_text("#散步")
    expect(panel.get_by_role("tabpanel", name="标签")).to_contain_text("河畔")
    btn("折叠右侧面板").click()
    expect(panel).not_to_be_visible()
    btn("折叠侧边栏").click()
    btn("展开右侧面板").click()
    btn("展开侧边栏").click()
    tab("大纲")
    assert area.evaluate(
        "e=>e===window.qaEditor && e.selectionStart===3 && e.selectionEnd===4"
    )
    expect(area).to_have_value(text)
    print("PASS U1 three columns, independent fold, same editor selection and tag sync")
    headings = panel.locator(".outline-line")
    expect(headings).to_have_count(3)
    expect(headings.nth(1)).to_contain_text("转角")
    headings.last.click()
    page.wait_for_function(
        "e=>e.selectionStart===e.value.lastIndexOf('## 转角') && e.scrollTop>0",
        arg=area.element_handle(),
    )
    btn("分屏").click()
    headings.nth(1).click()
    expect(page.locator(".prose-md h2").first).to_be_in_viewport()
    btn("预览").click()
    headings.last.click()
    expect(page.locator(".prose-md h2").last).to_be_in_viewport()
    btn("编辑").click()
    text += "\n尾声\n---\n"
    area.fill(text)
    expect(headings).to_have_count(4)
    expect(headings.last).to_contain_text("尾声")
    print(
        "PASS U2 live outline, fenced code, duplicate headings, edit/split/preview jumps"
    )
    for width in (1024, 768, 390, 360):
        size(width)
        expect(panel).not_to_be_visible()
        btn("展开右侧面板").click()
        expect(panel).to_be_visible()
        tab("属性")
        expect(panel).to_contain_text("河畔")
        assert panel.evaluate("p=>p.scrollWidth<=p.clientWidth")
        if width == 390:
            capture("phone-panel")
        page.keyboard.press("Escape")
        expect(panel).not_to_be_visible()
        expect(area).to_have_value(text)
    print("PASS U3 tablet and phone drawers, Escape, no overflow")
    size(1280, 800)
    page.get_by_role("link", name="新建记录").click()
    expect(area).to_have_value("")
    page.get_by_label("切换草稿").select_option(index=1)
    expect(area).to_have_value(text)
    page.get_by_role("link", name="我的记录").click()
    expect(page.locator(".archive-new")).to_be_visible()
    page.locator(".archive-new").click()
    expect(area).to_have_value("")
    page.get_by_label("切换草稿").select_option(index=1)
    expect(area).to_have_value(text)
    page.reload()
    expect(area).to_have_value(text)
    expect(panel).to_contain_text("河畔")
    print(
        "PASS U4 new from sidebar and archive, recover original draft including properties"
    )
    btn("保存记录").click()
    dialog = page.locator(".entry-detail")
    expect(dialog.locator("article h1")).to_have_text("雨后")
    expect(dialog.locator(".record-marks")).to_contain_text("河畔")
    dialog.get_by_role("tab", name="大纲").click()
    dialog.locator(".outline-line").last.click()
    expect(dialog.locator("article h2").last).to_be_in_viewport()
    dialog.get_by_role("tab", name="属性").click()
    dialog.get_by_role("button", name="编辑记录属性").click()
    dialog.get_by_role("button", name="天气", exact=True).click()
    dialog.get_by_role("button", name="雨天", exact=True).click()
    expect(dialog.get_by_label("记录正文")).to_have_value(text)
    btn("保存修改").click()
    expect(dialog.locator(".record-marks")).to_contain_text("雨天")
    btn("关闭").click()
    page.get_by_role("link", name="我的记录").click()
    expect(page.locator(".row-labels")).to_contain_text("雨天")
    expect(page.locator(".timeline .row")).to_contain_text("[代码]")
    expect(page.locator(".timeline .row")).not_to_contain_text("```")
    capture("archive")
    tab("大纲")
    page.locator(".outline-line").last.click()
    expect(dialog.locator("article h2").last).to_be_in_viewport()
    btn("关闭").click()
    print("PASS U5 saved record outline, property edit, archive tags and reopen")
    page.get_by_role("link", name="记忆对话").click()
    box = page.get_by_label("你的问题")
    expect(box).to_be_visible()
    for width in (1366, 390):
        size(width)
        y = box.bounding_box()["y"]
        assert 650 < y < 840, y
        box.fill("雨后")
        btn("发送问题").click()
        expect(box).to_have_value("")
        expect(box).to_be_in_viewport()
        assert abs(box.bounding_box()["y"] - y) < 5
    print("PASS U6 fixed input")
    size(1366)
    page.get_by_role("link", name="我的记录").click()
    expect(page.locator(".inspector")).to_contain_text("河畔")
    page.locator(".timeline .row").click()
    page.once("dialog", lambda d: d.accept())
    dialog.get_by_role("button", name="删除", exact=True).click()
    expect(dialog).not_to_be_visible()
    expect(page.locator(".inspector")).to_contain_text("暂无记录")
    expect(page.locator(".inspector")).not_to_contain_text("河畔")
    assert not errors, errors
    print("PASS U7 deleted test record leaves no stale context; no app console errors")
    page.close()
