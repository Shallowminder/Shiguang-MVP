"""Markdown and attachment regression. Called only inside regression.py's isolated context."""

import io
import os
import sys
import uuid
import wave
from pathlib import Path

from PIL import Image
from playwright.sync_api import expect


def exercise(ctx):
    page = ctx.new_page()
    page.set_default_timeout(16000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def btn(s):
        return page.get_by_role("button", name=s, exact=True)

    def field(s):
        return page.get_by_label(s, exact=True)

    def inspect(view):
        for width in (390, 1366):
            page.set_viewport_size({"width": width, "height": 844})
            page.wait_for_timeout(450)
            if os.getenv("QA_CAPTURES"):
                page.screenshot(
                    path=Path(os.environ["QA_CAPTURES"]) / f"{view}-{width}.png"
                )
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), (
                view
            )
            assert page.evaluate(
                "!document.querySelector('dialog') || document.querySelector('dialog').scrollWidth<=document.querySelector('dialog').clientWidth+1"
            ), view

    page.goto("http://127.0.0.1:3000")
    btn("第一次来？创建账号").click()
    page.locator("[name=name]").fill("md" + uuid.uuid4().hex[:10])
    page.locator("[name=password]").fill("only-test-md")
    btn("注册并开始记录").click()
    body = field("记录正文")
    expect(body).to_be_enabled()
    shortcuts = ("Control+b", "Meta+b") if sys.platform == "darwin" else ("Control+b",)
    for shortcut in shortcuts:
        body.fill("开头中间结尾")
        body.evaluate("el=>{el.focus();el.setSelectionRange(2,4)}")
        body.press(shortcut)
        expect(body).to_have_value("开头**中间**结尾")
        # Editor.caret restores the selection on the next animation frame.
        page.wait_for_function(
            """el => document.activeElement === el &&
                el.selectionStart === 4 && el.selectionEnd === 6""",
            arg=body.element_handle(),
            timeout=2000,
        )
        print(f"Verified bold selection: {shortcut}", flush=True)
    body.fill(
        "# 今天的记录\n## 二级\n### 三级\n**晨光** *海风* ~~昨天~~\n\n- 阅读\n- 学习\n\n1. 第一\n\n> 引用\n\n---\n\n```\n#代码\n```\n\n`#行内` [参考](https://example.org/#链接) \\#转义\n\n<img src=x onerror=alert(1)> 今天很开心 #上海 #新灵感"
    )
    btn("创建 #新灵感 · 自定义").click()
    expect(page.locator(".tag-picker")).to_have_count(0)
    body.press("End")
    body.press_sequentially("#")
    expect(btn("#新灵感 · 自定义")).to_be_visible()
    btn("#新灵感 · 自定义").click()
    btn("分屏").click()
    for selector in (
        "h1",
        "h2",
        "h3",
        "strong",
        "em",
        "s",
        "ul",
        "ol",
        "blockquote",
        "hr",
        "pre",
        "a",
    ):
        expect(page.locator(".prose-md " + selector).first).to_be_visible()
    expect(page.locator(".prose-md img")).to_have_count(0)
    inspect("split")
    btn("预览").click()
    expect(body).not_to_be_visible()
    btn("编辑").click()
    print(
        "PASS M1 formatting, selection, autocomplete, HTML, split and preview",
        flush=True,
    )
    btn("时间").click()
    field("开始时间").fill("2026-08-10T09:30")
    field("结束时间").fill("2026-08-11T16:10")
    btn("地点").click()
    field("地点名称").fill("上海")
    btn("添加").click()
    btn("人物").click()
    field("人物名称").fill("小李")
    field("人物关系").fill("同学")
    btn("添加").click()
    for k, n in [
        ("心情", "平静"),
        ("活动", "阅读"),
        ("天气", "晴天"),
        ("主题", "成长"),
    ]:
        btn(k).click()
        btn(n).click()
    inspect("dimensions")
    btn("主题").click()
    image = io.BytesIO()
    Image.new("RGB", (80, 60), "teal").save(image, "PNG")
    field("图片文件").set_input_files(
        dict(name="sample.png", mimeType="image/png", buffer=image.getvalue())
    )
    expect(page.locator(".attachment img")).to_be_visible()
    audio = io.BytesIO()
    with wave.open(audio, "wb") as f:
        f.setparams((1, 2, 8000, 0, "NONE", ""))
        f.writeframes(bytes(16000))
    field("音频文件").set_input_files(
        dict(name="silent.wav", mimeType="audio/wav", buffer=audio.getvalue())
    )
    field("语音转写").fill("今天散步")
    assert page.evaluate(
        "Object.keys(localStorage).filter(k=>k.startsWith('shiguang.draft.')).some(k=>localStorage.getItem(k).includes('今天散步'))"
    )
    page.reload()
    expect(field("语音转写")).to_have_value("今天散步")
    expect(page.locator(".attachment img")).to_be_visible()
    page.locator(".attachment input[type=checkbox]").check()
    with page.expect_response(
        lambda r: r.url.endswith("/api/records") and r.request.method == "POST"
    ) as saved:
        btn("保存记录").click()
    assert saved.value.ok, saved.value.text()[:100]
    dialog = page.locator("dialog")
    expect(dialog.locator("article h1")).to_have_text("今天的记录")
    expect(dialog.locator("article img")).to_be_visible()
    assert dialog.locator("article img").evaluate(
        "el=>el.decode().then(()=>el.naturalWidth===80)"
    )
    player = dialog.locator("audio")
    assert player.evaluate(
        "async el=>{el.muted=true;await el.play();const ok=!el.paused;el.pause();return ok}"
    )
    original = player.get_attribute("src")
    expect(dialog.locator(".record-marks")).to_contain_text("同学")
    expect(dialog.locator(".record-marks a").filter(has_text="上海")).to_have_count(1)
    expect(dialog.locator(".record-marks")).not_to_contain_text("行内")
    expect(dialog.locator(".fact").filter(has_text="转写依据：「散步」")).to_have_count(
        1
    )
    inspect("rich-detail")
    print(
        "PASS M2 structured fields, restored uploads, decoded picture and audio playback",
        flush=True,
    )
    page.once("dialog", lambda d: d.accept())
    dialog.get_by_text("批量确认", exact=False).click()
    expect(dialog.locator(".fact[data-state=pending]")).to_have_count(0)
    expect(dialog.locator(".record-marks")).to_contain_text("识别后确认")
    btn("编辑原文").click()
    dialog.get_by_label("语音转写", exact=True).fill("修正后的转写")
    page.reload()
    page.locator(".recent-list button").first.click()
    btn("编辑原文").click()
    expect(dialog.get_by_label("语音转写", exact=True)).to_have_value("修正后的转写")
    btn("保存修改").click()
    expect(dialog.locator(".attachment").filter(has_text="修正后的转写")).to_have_count(
        1
    )
    assert player.get_attribute("src") == original
    expect(dialog.locator(".fact").filter(has_text="散步")).to_have_count(0)
    expect(dialog.locator(".fact[data-state=confirmed]").first).to_be_visible()
    btn("关闭").click()
    print(
        "PASS M3 batch confirmation, corrected transcript and immutable recording",
        flush=True,
    )
    page.get_by_role("link", name="我的记录").click()
    field("记录类型").select_option("image")
    expect(page.locator(".timeline .row")).to_have_count(1)
    page.locator(".tag-library summary").click()
    field("筛选标签类别").select_option("location")
    page.locator(".tag-library fieldset .tokens button").filter(has_text="上海").click()
    expect(page.locator(".tag-detail")).to_contain_text("1 条记录")
    field("标签名称").fill("上海市")
    btn("保存标签").click()
    expect(page.locator(".tag-detail h2")).to_have_text("#上海市")
    expect(page.locator(".inspector .property-line").filter(has_text="地点")).to_contain_text("上海市")
    expect(page.locator(".timeline .row")).to_have_count(1)
    inspect("tag-library")
    page.locator(".timeline .row").click()
    expect(page.locator("article")).to_contain_text("#上海")
    expect(page.locator(".record-marks")).to_contain_text("上海市")
    assert not errors, errors
    print(
        "PASS M4 library, tag detail, type filter, rename without rewriting original",
        flush=True,
    )
    page.locator(".record-marks a").filter(has_text="上海市").click()
    expect(page.locator(".tag-detail h2")).to_have_text("#上海市")
    page.get_by_role("link", name="写下记录").click()
    expect(body).to_be_enabled()
    # Use a silent stream in place of microphone access. MediaRecorder and
    # the server's audio decoder both run normally.
    page.evaluate("""() => {
      window.testAudio = new AudioContext();
      navigator.mediaDevices.getUserMedia = async () => {
        await window.testAudio.resume();
        window.testOutput = window.testAudio.createMediaStreamDestination();
        const silent = window.testAudio.createBufferSource();
        silent.buffer=window.testAudio.createBuffer(1,48000,48000);
        silent.loop=true;
        silent.connect(window.testOutput);
        silent.start();
        return window.testOutput.stream;
      }
    }""")
    btn("开始录音").click()
    expect(btn("结束录音")).to_be_visible()
    page.wait_for_timeout(1200)
    btn("结束录音").click()
    page.wait_for_timeout(600)
    if not page.locator(".attachment audio").count():
        print(
            "Recorder state", page.locator(".writer").inner_text(), errors, flush=True
        )
    expect(page.locator(".attachment audio")).to_be_visible()
    page.evaluate("() => window.testAudio.close()")
    btn("保存记录").click()
    expect(dialog.locator("audio")).to_be_visible()
    btn("关闭").click()
    print("PASS M5 detail tag navigation and silent MediaRecorder upload", flush=True)
    page.route(
        "https://geocoding-api.open-meteo.com/**",
        lambda r: r.fulfill(
            json={
                "results": [{"name": "上海", "latitude": 31.23, "longitude": 121.47}]
            },
            headers={"Access-Control-Allow-Origin": "*"},
        ),
    )
    page.route("https://archive-api.open-meteo.com/**", lambda r: r.abort())
    field("记录日期").fill("2025-06-01")
    expect(page.get_by_role("tab", name="属性")).to_be_visible()
    btn("地点").click()
    field("地点名称").fill("上海")
    btn("在线查地点").click()
    page.locator(".place").click()
    btn("天气").click()
    btn("查询天气").click()
    expect(page.locator(".dimensions")).to_contain_text("未获取可靠结果")
    expect(field("天气名称")).to_have_value("")
    page.route(
        "https://archive-api.open-meteo.com/**",
        lambda r: r.fulfill(
            json={"daily": {"weather_code": [0]}},
            headers={"Access-Control-Allow-Origin": "*"},
        ),
    )
    btn("查询天气").click()
    expect(field("天气名称")).to_have_value("晴天")
    expect(page.locator(".tokens.selected")).not_to_contain_text("晴天")
    btn("添加").click()
    expect(page.locator(".tokens.selected")).to_contain_text("晴天")
    assert not errors, errors
    print(
        "PASS M6 stub geocoding, weather failure, result and explicit acceptance",
        flush=True,
    )
    page.close()
