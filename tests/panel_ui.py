"""Exercise the real HTML panel in an offline Chromium profile with a fake Orca host.

Install Playwright for Python and its Chromium browser, then run
`python tests/panel_ui.py`. Add `--screenshots <folder>` for synthetic examples.
"""

import argparse
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

PANEL = Path(__file__).resolve().parents[1] / "panel"
URL = "https://panel.test/index.html"
ROWS = "article.row"
SOURCE_TAG = "卡兹克提示词"
TEMPLATE = "从 {{入口方法}} 开始，追踪「{{业务场景}}」的调用链。\n\n列出关键分支、数据变化和最适合打断点的位置。"

# Keep state only within this page session, including across page.reload().
STORAGE_HOST = """
const listeners = new Set()
const host = window.fixture = { copies: [], denyCopy: false, denyWrite: false, saves: 0 }
const changed = key => listeners.forEach(fn => fn({ key }))
window.orca = {
  locale: 'zh-CN',
  storage: {
    async get(key) { return JSON.parse(sessionStorage.getItem(key)) },
    async set(key, value) {
      if (host.denyWrite || key === host.denyKey) throw Error('Storage full')
      sessionStorage.setItem(key, JSON.stringify(value))
      if (key === 'library') host.saves++
      changed(key)
    },
    async delete(key) { sessionStorage.removeItem(key); changed(key) },
    async keys() { return Object.keys(sessionStorage) },
    onDidChange(fn) { listeners.add(fn); return { dispose: () => listeners.delete(fn) } }
  },
  files: {
    async saveAs({ data }) {
      host.backup = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data))
      return { status: 'saved' }
    }
  }
}
"""
HOST = (
    STORAGE_HOST
    + """
Object.defineProperty(navigator, 'clipboard', { value: undefined })
document.execCommand = command => {
  if (command !== 'copy' || host.denyCopy) return false
  const target = document.activeElement
  const event = new ClipboardEvent('copy', {
    clipboardData: new DataTransfer(), bubbles: true, cancelable: true
  })
  target.dispatchEvent(event)
  const text = event.defaultPrevented
    ? event.clipboardData.getData('text/plain')
    : target.value.slice(target.selectionStart, target.selectionEnd)
  host.copies.push(text)
  return true
}
"""
)


def serve_panel(route):
    url = urlsplit(route.request.url)
    if url.netloc != "panel.test":
        route.abort()
        return
    file = (PANEL / url.path.lstrip("/")).resolve()
    if file.parent != PANEL or not file.is_file():
        route.abort()
        return
    content_type = {".js": "text/javascript", ".css": "text/css", ".html": "text/html"}
    route.fulfill(path=file, content_type=content_type[file.suffix] + "; charset=utf-8")


def library(*samples):
    items = [
        {"id": i, "title": title, "body": body, "pinned": i == 1, "tags": tags}
        for i, (title, body, tags) in enumerate(samples, 1)
    ]
    return {"version": 1, "nextId": len(items) + 1, "items": items}


def tool(page, selector):
    page.locator("#tools").click()
    page.locator(selector).click()


def seed(page, data, via_file=False):
    tool(page, "#import")
    text = json.dumps(data, ensure_ascii=False)
    if via_file:
        page.locator("#import-file").set_input_files(
            {
                "name": "prompts.json",
                "mimeType": "application/json",
                "buffer": text.encode(),
            }
        )
    else:
        page.locator("#import-json").fill(text)
    expect(page.locator("#merge")).to_be_enabled()
    page.locator("#merge").click()
    expect(page.locator(ROWS)).to_have_count(len(data["items"]))


def assert_fits(page):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    # ResizeObserver can change how many tags fit. Measure the visible buttons
    # together so an index from one layout cannot refer to a different layout.
    boxes = page.locator("button:visible").evaluate_all("""buttons => buttons.map(button => {
        const {left, right} = button.getBoundingClientRect()
        return {left, right, label: button.title || button.textContent}
    })""")
    assert boxes
    width = page.viewport_size["width"]
    for box in boxes:
        assert box["left"] >= -1 and box["right"] <= width + 1, box


def assert_tag_bar_fits(page):
    expect(page.locator("#tag-bar")).to_be_visible()
    # Let the resize callback update the tag strip before checking its width.
    page.evaluate(
        "() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r())))"
    )
    page.wait_for_function(
        """() => {
          const bar = document.querySelector('#tag-bar')
          const bounds = bar.getBoundingClientRect()
          const buttons = [...bar.querySelectorAll('button')]
            .map(button => button.getBoundingClientRect())
            .filter(box => box.width && box.height)
          return buttons.length > 0 && bar.scrollWidth <= bar.clientWidth + 1
            && buttons.every(box => box.left >= bounds.left - 1
              && box.right <= bounds.right + 1
              && box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 1)
        }""",
        timeout=3000,
    )
    expect(page.locator("#tags-list button").first).to_have_text("全部")
    assert_fits(page)


def assert_rows(page, ids):
    rows = page.locator(ROWS)
    expect(rows).to_have_count(len(ids))
    for row, item_id in enumerate(ids):
        expect(rows.nth(row)).to_have_attribute("data-id", str(item_id))


def prompt_row(page, item_id):
    return page.locator(f'{ROWS}[data-id="{item_id}"]')


def wait_for_recency(page, item_id):
    # Clipboard success is synchronous. The separate recency write must reach
    # storage before we test persistence across a reload or in an export.
    page.wait_for_function(
        "id => JSON.parse(sessionStorage.library).data.items[0].id === id",
        arg=item_id,
    )


def drag_before(page, handle, target):
    handle.scroll_into_view_if_needed()
    target.scroll_into_view_if_needed()
    start = handle.bounding_box()
    end = target.bounding_box()
    assert start and end
    page.mouse.move(start["x"] + start["width"] / 2, start["y"] + start["height"] / 2)
    page.mouse.down()
    page.mouse.move(end["x"] + end["width"] / 2, end["y"] + end["height"] / 4, steps=12)
    page.mouse.up()


def keyboard_and_templates(page):
    prompt = "  # {{对象}}\r\n给 {{对象}} 做一次 {{任务}}。\n "
    data = library(("代码审查", "只列出风险。", ["审查"]), ("复查", prompt, ["审查"]))
    seed(page, data)
    search = page.locator("#search")
    search.fill("审查")
    search.press("ArrowDown")
    search.dispatch_event(
        "keydown", {"key": "Enter", "isComposing": True, "bubbles": True}
    )
    assert page.evaluate("fixture.copies") == []
    search.press("Enter")
    expect(page.locator(".field-value").first).to_be_focused()
    assert page.evaluate("fixture.copies") == []
    page.keyboard.press("Escape")
    expect(search).to_be_focused()
    # The copy icon preserves the original template, including CRLF.
    page.locator('.row.selected [data-action="copy"]').click()
    assert page.evaluate("fixture.copies") == [prompt]
    wait_for_recency(page, data["items"][1]["id"])
    search.focus()
    search.press("Shift+Enter")
    expect(page.locator(".field-value").first).to_be_focused()
    page.keyboard.press("Escape")
    expect(search).to_be_focused()
    search.fill("复查 一次")
    expect(page.locator(ROWS)).to_have_count(1)
    page.locator('[data-action="fill"]').click()
    values = page.locator(".field-value")
    expect(values).to_have_count(2)
    values.first.fill("模块 A")
    expect(page.locator("#copy-preview")).to_be_disabled()
    values.last.fill("性能分析")
    filled = prompt.replace("{{对象}}", "模块 A").replace("{{任务}}", "性能分析")
    expect(page.locator("#preview")).to_have_text(filled)
    assert_fits(page)
    page.locator("#copy-preview").click()
    assert page.evaluate("fixture.copies") == [prompt, filled]
    if page.locator("#back").is_visible():
        page.locator("#back").click()
    tool(page, "#export")
    backup = page.evaluate("fixture.backup")
    assert backup["items"][0]["body"] == prompt
    assert "性能分析" not in json.dumps(backup, ensure_ascii=False)


def editing_and_recovery(page):
    page.locator("#new").click()
    page.locator("#title").fill("新建草稿")
    page.locator("#tags").fill("工具，开发")
    body = page.locator("#body")
    body.fill("请补充测试。")
    assert_fits(page)
    page.locator("#cancel").click()
    page.locator("#keep").click()
    expect(body).to_have_value("请补充测试。")
    page.evaluate("fixture.denyWrite = true")
    body.press("Control+Enter")
    expect(page.locator("#notice")).to_be_visible()
    expect(body).to_have_value("请补充测试。")
    expect(page.locator("#save")).to_be_enabled()
    page.evaluate("fixture.denyWrite = false")
    body.press("Control+Enter")
    expect(page.locator(ROWS)).to_have_count(1)
    page.locator('[data-action="edit"]').click()
    page.locator("#title").fill("生成测试")
    page.locator("#save").click()
    expect(page.locator(ROWS)).to_contain_text("生成测试")
    page.locator('[data-action="edit"]').click()
    page.locator("#remove").click()
    expect(page.locator(ROWS)).to_have_count(0)
    page.locator("#undo").click()
    expect(page.locator(ROWS)).to_have_count(1)
    page.reload()
    expect(page.locator(ROWS)).to_contain_text("生成测试")
    tool(page, "#export")
    backup = page.evaluate("fixture.backup")
    assert backup["items"][0]["tags"] == ["工具", "开发"]
    tool(page, "#import")
    page.locator("#import-json").fill("invalid")
    expect(page.locator("#merge")).to_be_disabled()
    page.reload()
    expect(page.locator(ROWS)).to_have_count(1)
    page.evaluate("sessionStorage.clear()")
    page.reload()
    seed(page, backup, via_file=True)
    page.evaluate("fixture.denyCopy = true")
    page.locator('[data-action="copy"]').click()
    manual = page.locator("#manual")
    expect(manual).to_be_visible()
    expect(manual).to_have_value("请补充测试。")
    assert manual.evaluate(
        "e => e.selectionStart === 0 && e.selectionEnd === e.value.length"
    )
    assert page.evaluate("fixture.copies") == []


def first_use(page):
    expect(page.locator("#tag-bar")).to_be_hidden()
    first = page.get_by_role("button", name="第一性原理找根因", exact=True)
    direct = page.locator("#list .sample-copy").first
    direct.click()
    expect(direct).to_be_focused()
    expect(first).to_be_visible()
    first.click()
    body = page.locator("#preview").text_content()
    assert "第一性原理" in body and "修复" in body
    assert page.evaluate("fixture.copies") == [body]
    expect(page.locator("#fill")).to_be_hidden()
    expect(page.locator("#copy-preview")).to_be_enabled()
    expect(page.locator("#credit")).to_contain_text("原文")
    expect(page.locator("#prompt-tools")).to_be_hidden()
    assert_fits(page)
    assert page.evaluate("sessionStorage.length") == 0
    page.locator("#edit-preview").click()
    expect(page.locator("#body")).to_have_value(body)
    expect(page.locator("#selected-tags button")).to_have_text([SOURCE_TAG, "排查"])
    assert page.evaluate("sessionStorage.length") == 0
    page.locator("#save").click()
    expect(page.locator(ROWS)).to_have_count(1)
    page.locator("#search").fill("修复")
    expect(page.locator(".excerpt mark")).to_have_text("修复")
    page.locator("#search").press("Enter")
    assert page.evaluate("fixture.copies") == [body, body]
    tool(page, "#export")
    assert page.evaluate("fixture.backup.items[0].body") == body
    assert page.evaluate("fixture.backup.items[0].tags") == [SOURCE_TAG, "排查"]
    page.locator("#featured").click()
    page.locator("#sample-list .sample").first.click()
    page.locator("#edit-preview").click()
    page.locator("#save").click()
    expect(page.locator("#library")).to_be_visible()
    assert page.evaluate("fixture.saves") == 1


def curated_import(page):
    page.locator("#browse-all").click()
    action = page.locator("#import-curated")
    expect(action).to_have_text("全部导入")
    expect(page.locator("#curated-summary")).to_contain_text("11")
    assert page.evaluate("fixture.saves") == 0
    for width in (240, 280, 349, 420):
        page.set_viewport_size({"width": width, "height": 460})
        assert_fits(page)
    # Two activations in the same tick must publish only one snapshot.
    action.evaluate("button => { button.click(); button.click() }")
    expect(page.locator(ROWS)).to_have_count(11)
    expect(page.locator("#tags-list [aria-pressed=true]")).to_have_text(SOURCE_TAG)
    expect(page.locator("#notice")).to_contain_text("新增 11 条")
    assert page.evaluate("fixture.saves") == 1
    assert page.evaluate("fixture.copies") == []
    for width in (240, 280, 349, 420):
        page.set_viewport_size({"width": width, "height": 460})
        assert_tag_bar_fits(page)
        expect(page.locator("#manage-tags")).to_be_in_viewport(ratio=0.99)
        expect(page.locator("#tags-list [aria-pressed=true]")).to_be_in_viewport(
            ratio=0.99
        )
    tool(page, "#export")
    backup = page.evaluate("fixture.backup")
    entries = backup["items"]
    assert len({item["id"] for item in entries}) == 11
    assert all(
        set(item) == {"id", "title", "body", "pinned", "tags"}
        and not item["pinned"]
        and item["tags"][0] == SOURCE_TAG
        and len(item["tags"]) == 2
        for item in entries
    )
    assert entries[0]["tags"][1] == "排查" and entries[-1]["tags"][1] == "性能"
    bundled = page.evaluate("async () => (await import('./examples.js')).examples")
    assert [(item["title"], item["body"]) for item in entries] == [
        (item["title"], item["body"]) for item in bundled
    ]

    page.reload()
    expect(page.locator(ROWS)).to_have_count(11)
    page.locator("#featured").click()
    expect(action).to_have_text("查看已导入")
    action.press("Space")
    expect(page.locator("#tags-list [aria-pressed=true]")).to_have_text(SOURCE_TAG)
    assert page.evaluate("fixture.saves") == 0
    page.evaluate("sessionStorage.clear()")
    page.reload()
    seed(page, backup, via_file=True)
    tool(page, "#export")
    assert page.evaluate("fixture.backup") == backup


def partial_import_and_retry(page):
    first = page.locator(".welcome .sample").first
    first.click()
    title = page.locator("#prompt-title").text_content()
    body = page.locator("#preview").text_content()
    page.keyboard.press("Escape")
    custom_tags = [f"自己的标签{i}" for i in range(12)]
    data = library((title, body, custom_tags), (title, "我的改写", ["个人"]))
    seed(page, data)
    page.locator("#search").fill("我的改写")
    page.locator("#featured").click()
    summary = page.locator("#curated-summary")
    expect(summary).to_contain_text("新增 10 条")
    expect(summary).to_contain_text("补标签 1 条")
    action = page.locator("#import-curated")
    page.evaluate("fixture.denyWrite = true")
    action.click()
    expect(page.locator("#notice.error")).to_be_visible()
    expect(action).to_be_enabled()
    assert page.evaluate("JSON.parse(sessionStorage.library).data") == data
    page.evaluate("fixture.denyWrite = false")
    action.press("Enter")
    expect(page.locator("#notice")).to_contain_text("新增 10 条")
    expect(page.locator("#notice")).to_contain_text("补标签 1 条")
    expect(page.locator("#search")).to_have_value("")
    active = page.locator("#tags-list [aria-pressed=true]")
    expect(active).to_have_text(SOURCE_TAG)
    expect(active).to_be_in_viewport(ratio=0.95)
    expect(page.locator(ROWS)).to_have_count(11)
    expect(page.locator(ROWS).first.locator('[data-action="pin"]')).to_have_attribute(
        "aria-pressed", "true"
    )
    page.locator("#tags-list").get_by_text("全部", exact=True).click()
    expect(page.locator(ROWS)).to_have_count(12)
    tool(page, "#export")
    saved = page.evaluate("fixture.backup.items")
    assert saved[0] == {**data["items"][0], "tags": [*custom_tags, SOURCE_TAG]}
    assert saved[1] == data["items"][1]
    assert page.evaluate("fixture.saves") == 2

    # Copying and searching preserve the imported source filter and tag order.
    page.locator("#featured").click()
    page.locator("#import-curated").click()
    tag_order = page.evaluate("sessionStorage.tagOrder")
    page.locator(ROWS).nth(1).locator('[data-action="copy"]').click()
    page.wait_for_function("fixture.saves === 3")
    page.locator("#search").fill("Git")
    expect(active).to_have_text(SOURCE_TAG)
    expect(active).to_be_in_viewport(ratio=0.95)
    expect(page.locator("#search")).to_be_focused()
    page.keyboard.press("Escape")
    expect(page.locator("#search")).to_have_value("")
    expect(active).to_have_text(SOURCE_TAG)
    page.keyboard.press("Escape")
    expect(active).to_have_text("全部")
    expect(active).to_be_in_viewport(ratio=0.95)
    assert page.evaluate("sessionStorage.tagOrder") == tag_order


def independent_libraries(page):
    other = page.context.browser.new_page()
    try:
        other.route("**/*", serve_panel)
        other.add_init_script(HOST)
        other.goto(URL)
        for panel in (page, other):
            panel.locator("#browse-all").click()
        page.locator("#import-curated").click()
        expect(page.locator(ROWS)).to_have_count(11)
        expect(other.locator("#import-curated")).to_have_text("全部导入")
        assert other.evaluate("sessionStorage.length") == 0
        other.locator("#import-curated").click()
        expect(other.locator(ROWS)).to_have_count(11)
        # A second panel in the first profile removes its items while browsing.
        page.locator("#featured").click()
        expect(page.locator("#import-curated")).to_have_text("查看已导入")
        page.evaluate("""async () => {
          const {createStore} = await import('./storage.js')
          await createStore(orca.storage).update(lib => ({...lib, items: []}))
        }""")
        expect(page.locator("#import-curated")).to_have_text("全部导入")
        other.reload()
        expect(other.locator(ROWS)).to_have_count(11)
    finally:
        other.close()


def curated_limits(page):
    # A nearly full but valid backup must survive a rejected bulk import.
    seed(page, library(("长提示词", "x" * (1024**2 - 512), [])), via_file=True)
    revision = page.evaluate("sessionStorage.library")
    page.locator("#featured").click()
    page.locator("#import-curated").click()
    expect(page.locator("#notice.error")).to_contain_text("1 MiB")
    assert page.evaluate("sessionStorage.library") == revision
    page.keyboard.press("Escape")
    tool(page, "#export")
    assert page.evaluate("fixture.backup.items[0].body.length") == 1024**2 - 512

    # No ids available for new entries. Reading and copying must still work.
    page.evaluate("sessionStorage.clear()")
    page.reload()
    seed(page, {**library(("已有条目", "保留", [])), "nextId": 0xFFFFFFFF})
    page.locator("#featured").click()
    expect(page.locator("#import-curated")).to_be_disabled()
    expect(page.locator("#curated-summary")).to_contain_text("编号")
    page.locator("#sample-list .sample-copy").first.click()
    assert "第一性原理" in page.evaluate("fixture.copies.pop()")
    assert page.evaluate("fixture.saves") == 1


def curated_prompts(page):
    page.get_by_role("button", name="浏览全部精选提示词").click()
    samples = page.locator("#sample-list .sample")
    direct = page.locator("#sample-list .sample-copy")
    expect(samples).to_have_count(11)
    expect(direct).to_have_count(11)
    assert_fits(page)
    bodies = set()
    for i in range(11):
        direct.nth(i).click()
        expect(direct.nth(i)).to_be_focused()
        expect(samples.nth(i)).to_be_visible()
        samples.nth(i).click()
        body = page.locator("#preview").text_content()
        assert body.strip() and "{{" not in body and "undefined" not in body
        bodies.add(body)
        expect(page.locator(".field-value, #try-values")).to_have_count(0)
        expect(page.locator("#fill")).to_be_hidden()
        expect(page.locator("#copy-preview")).to_be_enabled()
        expect(page.locator("#credit")).to_be_visible()
        expect(page.locator("#credit")).to_contain_text("原文" if i == 0 else "整理")
        page.locator("#copy-preview").click()
        page.locator("#source").click()
        post = "2122268349707219333" if i < 10 else "2130126462825243134"
        assert page.evaluate("fixture.copies.splice(0)") == [
            body,
            body,
            f"https://x.com/Khazix0918/status/{post}",
        ]
        page.keyboard.press("Escape")
        expect(samples.nth(i)).to_be_focused()
    assert len(bodies) == 11
    # Distinguish runtime regressions from time spent waiting on review or CI.
    assert any(
        "PR" in text and "耗时" in text and ("程序" in text or "运行" in text)
        for text in bodies
    )
    assert page.evaluate("sessionStorage.length") == 0


def curated_navigation(page):
    page.set_viewport_size({"width": 280, "height": 350})
    browse = page.locator("#browse-all")
    sample = page.locator("#sample-list .sample").nth(8)
    scroller = page.locator("#content")
    browse.click()
    sample.scroll_into_view_if_needed()
    top = scroller.evaluate("el => el.scrollTop")
    assert top > 0
    for modified in (False, True):
        sample.click()
        page.locator("#edit-preview").click()
        if modified:
            page.locator("#body").fill("只在草稿中保留")
        page.locator("#cancel").click()
        if modified:
            page.locator("#drop").click()
        expect(sample).to_be_focused()
        expect(sample).to_be_in_viewport()
        expect(page.locator("#body")).to_have_value("")
        assert scroller.evaluate("el => el.scrollTop") == top
    page.keyboard.press("Escape")
    expect(browse).to_be_focused()
    assert page.evaluate("sessionStorage.length") == 0
    seed(page, library(("私人条目", "不会混入精选内容。", ["标签"])))
    page.locator("#search").fill("私人")
    featured = page.locator("#featured")
    featured.click()
    expect(sample).to_be_visible()
    page.keyboard.press("End")
    expect(page.locator("#sample-list .sample").last).to_be_focused()
    page.keyboard.press("ArrowUp")
    page.keyboard.press("Tab")
    page.keyboard.press("ArrowUp")
    expect(page.locator("#sample-list .sample-copy").nth(8)).to_be_focused()
    page.keyboard.press("Enter")
    assert "PR" in page.evaluate("fixture.copies.pop()")
    page.keyboard.press("Home")
    expect(page.locator("#sample-list .sample-copy").first).to_be_focused()
    page.keyboard.press("Escape")
    expect(featured).to_be_focused()
    expect(page.locator("#search")).to_have_value("私人")
    tool(page, "#browse")
    page.keyboard.press("Escape")
    expect(page.locator("#tools")).to_be_focused()
    tool(page, "#export")
    assert page.evaluate("fixture.backup.items.length") == 1


def examples_and_density(page):
    expect(page.locator("h1").first).to_contain_text("PromptKit")
    page.locator("#tools").click()
    expect(page.locator("#browse")).to_be_focused()
    page.keyboard.press("ArrowDown")
    expect(page.locator("#starters")).to_be_focused()
    page.keyboard.press("End")
    expect(page.locator("#feedback")).to_be_focused()
    page.keyboard.press("ArrowUp")
    expect(page.locator("#help")).to_be_focused()
    page.keyboard.press("ArrowUp")
    expect(page.locator("#import")).to_be_focused()
    page.keyboard.press("Escape")
    expect(page.locator("#tools")).to_be_focused()
    seed(page, library(("新模板", "先阅读 {{文件}}，再找出关键约束。", ["阅读"])))
    page.locator("#compact").click()
    expect(page.locator(".excerpt")).to_be_hidden()
    page.reload()
    expect(page.locator("#compact")).to_have_attribute("aria-pressed", "true")
    page.locator("#search").fill("关键")
    expect(page.locator(".excerpt mark")).to_have_text("关键")
    expect(page.locator(".excerpt")).to_be_visible()
    page.locator('[data-action="fill"]').click()
    expect(page.locator(".field-value")).to_be_focused()
    page.locator(".field-value").fill("CHANGELOG.md")
    page.locator(".field-value").press("Control+Enter")
    assert page.evaluate("fixture.copies") == ["先阅读 CHANGELOG.md，再找出关键约束。"]
    page.keyboard.press("Escape")
    tool(page, "#browse")
    expect(page.locator("#sample-list .sample")).to_have_count(11)
    page.keyboard.press("Escape")
    expect(page.locator("#search")).to_have_value("关键")
    assert_fits(page)


def import_and_preview(page):
    original = " \r\n<img src=x>\r\n<span>HTML</span>\r\n "
    data = library(("代码片段", original, ["示例"]), ("下载备份", "导出文件", ["文件"]))
    seed(page, data)
    tool(page, "#import")
    page.locator("#import-json").fill(json.dumps(data))
    expect(page.locator("#summary")).to_contain_text("跳过 2 条")
    expect(page.locator("#merge")).to_be_disabled()
    expect(page.locator("#summary")).not_to_contain_text("代码片段")
    extra = library(("新条目", "待合并", []))["items"][0]
    extra["id"] = 3
    data["items"].append(extra)
    data["nextId"] = 4
    page.locator("#import-json").fill(json.dumps(data))
    expect(page.locator("#summary")).to_contain_text("新条目")
    expect(page.locator("#summary")).not_to_contain_text("代码片段")
    page.locator("#back").click()
    page.locator("#tags-list").get_by_text("示例", exact=True).click()
    expect(page.locator(ROWS)).to_have_count(1)
    page.locator('[data-action="preview"]').click()
    expect(page.locator("#preview")).to_have_text(original)
    expect(page.locator("img")).to_have_count(0)
    page.locator("#edit-preview").click()
    page.locator("#title").fill("代码示例")
    page.locator("#save").click()
    row = page.locator(ROWS).filter(has_text="代码示例")
    row.locator('[data-action="copy"]').click()
    assert page.evaluate("fixture.copies") == [original]
    page.reload()
    expect(page.locator(ROWS)).to_have_count(2)
    expect(page.locator(ROWS).first).to_contain_text("代码示例")
    page.evaluate("fixture.denyWrite = true")
    page.locator(ROWS).last.locator('[data-action="copy"]').click()
    assert page.evaluate("fixture.copies") == ["导出文件"]
    expect(page.locator("#notice")).to_contain_text("已复制，但")


def edit_imported_body(page):
    title = "代码检查\n第二轮"
    tags = ["SQL, Postgres", "JSON，YAML"]
    seed(page, library((title, "原始正文", tags)), via_file=True)
    page.locator('[data-action="edit"]').click()
    page.locator("#body").fill("更新的正文")
    page.locator("#save").click()
    tool(page, "#export")
    assert page.evaluate("fixture.backup") == library((title, "更新的正文", tags))


def concurrent_edit(page):
    seed(page, library(("同步", "原文", ["A\nB"])))
    edit = page.locator('[data-action="edit"]')
    edit.click()
    # Simulate a second panel changing the pin after this editor was opened.
    page.evaluate("""async () => {
        const head = await orca.storage.get('library')
        head.data.items[0].pinned = false
        head.revision = '2-2-2-2'
        await orca.storage.set('library', head)
    }""")
    page.locator("#remove").click()
    page.locator("#undo").click()
    expect(page.locator('[data-action="pin"]')).to_have_attribute(
        "aria-pressed", "false"
    )

    edit.click()
    page.locator("#body").fill("本窗口草稿")
    page.evaluate("""async () => {
        const head = await orca.storage.get('library')
        head.data.items[0].tags = ['A', 'B']
        head.revision = '3-3-3-3'
        await orca.storage.set('library', head)
    }""")
    page.locator("#save").click()
    expect(page.locator("#notice")).to_contain_text("已在别处修改")
    expect(page.locator("#body")).to_have_value("本窗口草稿")
    assert page.evaluate(
        "(async () => (await orca.storage.get('library')).data.items[0].tags)()"
    ) == ["A", "B"]


def long_list(page):
    data = library(
        *[(f"常用任务 {i}", "运行" * 20 + f"检查 {i}", []) for i in range(60)]
    )
    del data["version"]
    for item in data["items"]:
        del item["tags"]
    seed(page, data, via_file=True)
    expect(page.locator("#tag-bar")).to_be_hidden()
    last = page.locator(ROWS).last.locator('[data-action="copy"]')
    last.scroll_into_view_if_needed()
    scroller = page.locator("#list")
    top = scroller.evaluate("e => e.scrollTop")
    assert top > 0
    page.locator(ROWS).last.locator('[data-action="preview"]').click()
    page.keyboard.press("Escape")
    expect(page.locator(ROWS).last).to_be_in_viewport()
    assert scroller.evaluate("e => e.scrollTop") == top
    last.click()
    expect(last).to_be_focused()
    assert page.evaluate("fixture.copies") == [data["items"][-1]["body"]]
    expect(page.locator(ROWS).last).to_contain_text("常用任务 59")
    assert scroller.evaluate("e => e.scrollTop") == top
    wait_for_recency(page, data["items"][-1]["id"])
    page.reload()
    expect(page.locator(ROWS).nth(1)).to_contain_text("常用任务 59")
    page.locator("#search").fill("任务 检查 59")
    expect(page.locator(ROWS)).to_have_count(1)
    expect(page.locator(ROWS)).to_contain_text("检查 59")
    assert_fits(page)
    page.locator('[data-action="pin"]').click()
    page.locator("#search").press("Escape")
    expect(page.locator(ROWS).first).to_contain_text("常用任务 0")
    expect(page.locator(ROWS).nth(1)).to_contain_text("常用任务 59")


def tag_ordering(page):
    page.set_viewport_size({"width": 420, "height": 540})
    seed(page, library(("查询调用链", "示例内容", ["开发", "源码", "审查"])))
    bar = page.locator("#tags-list button")
    opener = page.locator("#manage-tags")
    picker = page.locator("#tag-picker")
    tags = page.locator("#tag-options .tag-select")
    tag_search = page.locator("#tag-search")
    search = page.locator("#search")
    expect(bar).to_have_text(["全部", "开发", "源码", "审查"])
    tool(page, "#export")
    backup = page.evaluate("fixture.backup")
    opener.click()
    expect(tag_search).to_be_focused()
    expect(tags).to_have_text(["开发", "源码", "审查"])

    options = page.locator("#tag-options .tag-option")
    review = options.filter(has=page.get_by_role("button", name="审查", exact=True))
    handle = review.locator(".grip")
    drag_before(page, handle, options.first)
    expect(tags).to_have_text(["审查", "开发", "源码"])
    handle.press("ArrowDown")
    expect(tags).to_have_text(["开发", "审查", "源码"])
    expect(handle).to_be_focused()
    page.keyboard.press("Escape")
    expect(picker).to_be_hidden()
    expect(opener).to_be_focused()
    expect(bar).to_have_text(["全部", "开发", "审查", "源码"])

    tool(page, "#export")
    assert page.evaluate("fixture.backup") == backup
    assert page.evaluate("fixture.copies") == []
    assert page.evaluate("fixture.saves") == 1
    page.reload()
    expect(bar).to_have_text(["全部", "开发", "审查", "源码"])
    search.fill("调用链")
    opener.click()
    tag_search.fill("源")
    tag_search.dispatch_event(
        "keydown", {"key": "Escape", "isComposing": True, "bubbles": True}
    )
    expect(picker).to_be_visible()
    expect(tags).to_have_text(["源码"])
    page.keyboard.press("Escape")
    expect(picker).to_be_hidden()
    expect(search).to_have_value("调用链")
    expect(opener).to_be_focused()

    # A preference-only failure leaves the library editable and exportable.
    page.evaluate("fixture.denyKey = 'tagOrder'")
    opener.click()
    tag_search.fill("源码")
    options.locator(".tag-first").click()
    page.keyboard.press("Escape")
    expect(page.locator("#notice.error")).to_be_visible()
    expect(search).to_have_value("调用链")
    tool(page, "#export")
    assert page.evaluate("fixture.backup") == backup
    page.reload()
    expect(bar).to_have_text(["全部", "开发", "审查", "源码"])
    previous_order = page.evaluate("JSON.parse(sessionStorage.tagOrder)")
    opener.click()
    tag_search.fill("源码")
    options.locator(".tag-first").click()
    page.keyboard.press("Escape")
    expect(bar).to_have_text(["全部", "源码", "开发", "审查"])
    page.wait_for_function(
        "previous => sessionStorage.tagOrder !== JSON.stringify(previous)",
        arg=previous_order,
    )
    search.fill("调用链")
    page.evaluate("value => orca.storage.set('tagOrder', value)", previous_order)
    expect(bar).to_have_text(["全部", "开发", "审查", "源码"])
    expect(search).to_have_value("调用链")


def overflowing_tags(page):
    tags = [f"标签{i:02}" for i in range(32)]
    long_tag = "这个很长的标签用于验证窄窗口里的可访问名称与选中状态" * 3
    seed(
        page,
        library(
            ("任务一", "示例一", tags),
            ("任务二", "示例二", [long_tag]),
        ),
    )
    opener = page.locator("#manage-tags")
    bar = page.locator("#tags-list")
    prefix = bar.locator("button")
    page.locator("#search").fill("任务")
    for color in ("light", "dark"):
        page.emulate_media(color_scheme=color)
        page.evaluate("(color) => document.documentElement.className = color", color)
        for width in (240, 280, 349, 420):
            page.set_viewport_size({"width": width, "height": 540})
            assert_tag_bar_fits(page)
            expect(opener).to_be_in_viewport(ratio=0.99)
            expect(opener).to_contain_text(str(len(tags) + 2 - prefix.count()))
    wide_prefix = prefix.all_text_contents()
    assert long_tag not in wide_prefix
    opener.click()
    assert_fits(page)
    expect(page.locator("#tag-options .tag-select")).to_have_text([*tags, long_tag])
    page.locator("#tag-search").fill("很长的标签")
    page.locator("#tag-options").get_by_role(
        "button", name=long_tag, exact=True
    ).click()
    expect(page.locator("#tag-picker")).to_be_hidden()
    expect(page.locator("#search")).to_have_value("任务")
    active = bar.get_by_role("button", name=long_tag, exact=True, pressed=True)
    expect(active).to_be_in_viewport(ratio=0.99)
    assert_rows(page, [2])
    for width in (240, 280, 349, 420):
        page.set_viewport_size({"width": width, "height": 540})
        assert_tag_bar_fits(page)
        expect(active).to_be_in_viewport(ratio=0.99)
    bar.get_by_role("button", name="全部", exact=True).click()
    expect(prefix).to_have_text(wide_prefix)
    expect(page.locator("#search")).to_have_value("任务")
    assert_rows(page, [1, 2])


def ranked_search(page):
    data = library(
        ("100 倍性能挑战", "从第一性原理出发。", ["性能"]),
        ("追踪调用链", "检查模块。", ["第一性原理", "排查"]),
        ("第一性原理找根因", "先读日志。", ["排查"]),
        ("用第一性原理做评审", "检查变更。", ["评审"]),
        ("第一性原理", "从已知事实出发。", ["思考"]),
    )
    data["items"][1]["pinned"] = True
    seed(page, data)
    move = '[data-action="move"]'
    search = page.locator("#search")
    expect(page.locator(move)).to_have_count(2)
    before = page.evaluate("sessionStorage.library")
    search.fill("第一性原理")
    assert_rows(page, [5, 3, 4, 2, 1])
    expect(page.locator(move)).to_have_count(0)
    expect(page.locator(".row.selected")).to_have_attribute("data-id", "5")
    assert page.evaluate("sessionStorage.library") == before
    search.dispatch_event("keydown", {"key": "Enter", "isComposing": True})
    assert page.evaluate("fixture.copies") == []
    search.press("Enter")
    assert page.evaluate("fixture.copies") == ["从已知事实出发。"]
    page.wait_for_function("JSON.parse(sessionStorage.library).data.items[0].id === 5")
    search.fill("第一性原理 排查")
    assert_rows(page, [2, 3])
    page.locator("#clear").click()
    assert_rows(page, [1, 2, 5, 3, 4])
    expect(page.locator(move)).to_have_count(2)


def duplicate_prompt(page):
    body = "  分析 {{模块}}。\r\n保留模板与空白。  "
    tags = ["评审", "Java", "a,b"]
    data = library(("我的模板", body, tags), ("我的模板（副本）", "旧副本", []))
    seed(page, data)
    before = page.evaluate("sessionStorage.library")
    source = prompt_row(page, 1).locator(".row-title")
    tools = page.locator("#prompt-tools")
    duplicate = page.locator("#duplicate")
    source.click()
    tools.click()
    expect(duplicate).to_be_focused()
    assert_fits(page)
    page.keyboard.press("Escape")
    expect(tools).to_be_focused()
    expect(duplicate).to_be_hidden()
    tools.press("Enter")
    duplicate.press("Shift+Tab")
    tools.press("Shift+Tab")
    expect(page.locator("#edit-preview")).to_be_focused()
    expect(duplicate).to_be_hidden()
    tools.press("Enter")
    # Holding Enter must not carry through to implicit save or the copy button.
    for _ in range(3):
        page.keyboard.down("Enter")
    page.keyboard.up("Enter")
    title = page.locator("#title")
    expect(title).to_be_focused()
    assert page.evaluate("sessionStorage.library") == before
    assert page.evaluate("fixture.copies") == []
    expect(title).to_have_value("我的模板（副本 2）")
    expect(page.locator("#body")).to_have_value(body.replace("\r\n", "\n"))
    expect(page.locator("#selected-tags button")).to_have_text(tags)
    expect(page.locator("#remove")).to_be_hidden()
    page.locator("#cancel").click()
    expect(page.locator("#library")).to_be_visible()
    expect(source).to_be_focused()
    assert page.evaluate("sessionStorage.library") == before

    # Cancel from a non-first item. Enter must reopen that prompt, not copy row one.
    second = prompt_row(page, 2).locator(".row-title")
    second.click()
    tools.click()
    duplicate.click()
    page.keyboard.press("Escape")
    expect(second).to_be_focused()
    expect(page.locator(".row.selected")).to_have_attribute("data-id", "2")
    page.keyboard.press("Enter")
    expect(page.locator("#preview")).to_have_text("旧副本")
    page.keyboard.press("Escape")
    assert page.evaluate("fixture.copies") == []
    assert page.evaluate("sessionStorage.library") == before

    source.click()
    tools.click()
    duplicate.click()
    title.fill("Java 版")
    page.locator("#cancel").click()
    page.locator("#keep").click()
    page.evaluate("fixture.denyWrite = true")
    page.locator("#save").click()
    expect(page.locator("#notice")).to_be_visible()
    expect(title).to_have_value("Java 版")
    assert page.evaluate("sessionStorage.library") == before
    page.evaluate("fixture.denyWrite = false")
    page.locator("#save").click()
    assert_rows(page, [1, 2, 3])
    tool(page, "#export")
    saved = page.evaluate("fixture.backup.items")
    assert saved[:2] == data["items"]
    assert saved[2] == {
        "id": 3,
        "title": "Java 版",
        "body": body,
        "tags": tags,
        "pinned": False,
    }
    assert page.evaluate("fixture.copies") == []


def pinned_ordering(page):
    data = library(
        ("回归 A", "示例 A", ["当前组"]),
        ("回归 B", "示例 B", ["隐藏组"]),
        ("回归 C", "示例 C", ["当前组"]),
        ("回归 X", "示例 X", ["当前组"]),
        ("回归 Y", "示例 Y", ["隐藏组"]),
    )
    for item in data["items"][:3]:
        item["pinned"] = True
    seed(page, data)
    search = page.locator("#search")
    bar = page.locator("#tags-list")
    move = '[data-action="move"]'
    assert_rows(page, [1, 2, 3, 4, 5])
    expect(prompt_row(page, 4).locator(move)).to_have_count(0)
    tool(page, "#export")
    backup = page.evaluate("fixture.backup")
    before = page.evaluate("sessionStorage.library")

    # Arrow keys during a pointer drag cannot commit a move. Releasing on
    # the same row after Escape must not open its preview.
    source = prompt_row(page, 1).locator(move).bounding_box()
    assert source
    page.mouse.move(source["x"] + 5, source["y"] + 10)
    page.mouse.down()
    page.mouse.move(source["x"] + 64, source["y"] + 10)
    page.keyboard.press("ArrowDown")
    page.keyboard.press("Escape")
    page.mouse.up()
    expect(page.locator("#secondary")).to_be_hidden()
    assert_rows(page, [1, 2, 3, 4, 5])

    bar.get_by_role("button", name="当前组", exact=True).click()
    assert_rows(page, [1, 3, 4])
    drag_before(page, prompt_row(page, 3).locator(move), prompt_row(page, 1))
    assert_rows(page, [3, 1, 4])
    drag_before(page, prompt_row(page, 3).locator(move), prompt_row(page, 4))
    assert_rows(page, [3, 1, 4])
    bar.get_by_role("button", name="全部", exact=True).click()
    assert_rows(page, [3, 2, 1, 4, 5])
    tool(page, "#export")
    assert page.evaluate("fixture.backup") == backup
    assert page.evaluate("sessionStorage.library") == before
    assert page.evaluate("fixture.copies") == []

    prompt_row(page, 2).locator('[data-action="edit"]').click()
    page.locator("#remove").click()
    assert_rows(page, [3, 1, 4, 5])
    page.locator("#undo").click()
    assert_rows(page, [3, 2, 1, 4, 5])

    search.fill("回归")
    search.press("ArrowDown")
    search.press("Enter")
    assert page.evaluate("fixture.copies") == [data["items"][1]["body"]]
    expect(search).to_be_focused()
    wait_for_recency(page, 2)
    search.fill("回归 ")
    assert_rows(page, [3, 2, 1, 4, 5])
    prompt_row(page, 5).locator('[data-action="copy"]').click()
    assert_rows(page, [3, 2, 1, 4, 5])
    wait_for_recency(page, 5)
    search.fill("回归")
    assert_rows(page, [3, 2, 1, 5, 4])

    page.locator("#compact").click()
    expect(page.locator(move)).to_have_count(0)
    search.fill("  ")
    expect(page.locator(move)).to_have_count(3)
    handle = prompt_row(page, 1).locator(move)
    handle.press("Home")
    assert_rows(page, [1, 3, 2, 5, 4])
    expect(handle).to_be_focused()
    page.reload()
    assert_rows(page, [1, 3, 2, 5, 4])
    expect(page.locator("#compact")).to_have_attribute("aria-pressed", "true")

    prompt_row(page, 2).locator('[data-action="pin"]').click()
    assert_rows(page, [1, 3, 5, 2, 4])
    prompt_row(page, 4).locator('[data-action="pin"]').click()
    assert_rows(page, [1, 3, 4, 5, 2])


def remote_pin_restore(page):
    data = library(("A", "one", ["A"]), ("B", "two", ["B"]), ("C", "three", ["C"]))
    data["items"][2]["pinned"] = True
    seed(page, data)
    assert_rows(page, [1, 3, 2])

    # A second panel restores a pinned entry. The order notification can be
    # processed before the library read triggered by the first notification.
    page.evaluate(
        """async () => {
          const snapshot = JSON.parse(sessionStorage.library)
          snapshot.revision = '9-9-9-9'
          snapshot.data.items[1].pinned = true
          await orca.storage.set('library', snapshot)
          await orca.storage.set('pinnedOrder', [3, 2, 1])
        }"""
    )
    assert_rows(page, [3, 2, 1])
    assert page.evaluate("JSON.parse(sessionStorage.pinnedOrder)") == [3, 2, 1]

    # An order write failure must not remove the user's only undo action.
    page.evaluate("fixture.denyKey = 'pinnedOrder'")
    prompt_row(page, 2).locator('[data-action="edit"]').click()
    page.locator("#remove").click()
    assert_rows(page, [3, 1])
    expect(page.locator("#notice")).to_contain_text("无法保存排序")
    page.evaluate("fixture.denyKey = null")
    page.locator("#undo").click()
    assert_rows(page, [3, 2, 1])
    page.reload()
    assert_rows(page, [3, 2, 1])


def screenshots(page, folder):
    folder.mkdir(parents=True, exist_ok=True)
    page.set_viewport_size({"width": 372, "height": 632})
    seed(
        page,
        library(
            (
                "代码审查",
                "检查本次改动，按影响范围列出问题。为每个问题标注文件位置，并给出复现步骤。",
                ["开发", "审查"],
            ),
            ("追踪调用链", TEMPLATE, ["开发", "源码"]),
            (
                "补齐边界测试",
                "为 {{函数}} 补充表驱动测试，覆盖空输入、重复请求和依赖超时，说明每种情况的预期结果。",
                ["测试"],
            ),
            (
                "整理技术文档",
                "将讨论整理成技术决策记录，说明备选方案、最终选择的理由和后续验证方法。",
                ["文档"],
            ),
            (
                "拆解需求",
                "把用户故事拆成独立可验收的任务，标明依赖顺序和检查方法。",
                ["规划"],
            ),
            (
                "定位慢查询",
                "根据查询计划，找出扫描行数最多的步骤，给出最小改动建议。",
                ["开发"],
            ),
        ),
    )
    page.reload()
    expect(page.locator(ROWS)).to_have_count(6)
    for view in ["list", "fill"]:
        if view == "fill":
            page.locator(ROWS).nth(1).locator('[data-action="fill"]').click()
            page.locator(".field-value").first.fill("OrderService.cancel")
            page.locator(".field-value").last.fill("取消订单后恢复库存")
        page.evaluate("document.activeElement.blur()")
        for theme, bg, fg, muted, border in [
            ("light", "#fbfbfc", "#242832", "#626976", "#e0e3e8"),
            ("dark", "#1c1e23", "#e5e7eb", "#a4aab5", "#363941"),
        ]:
            page.emulate_media(color_scheme=theme)
            page.evaluate("t => document.documentElement.className = t", theme)
            page.add_style_tag(
                content=f"""
                :root {{ --orca-background: {bg}; --orca-foreground: {fg};
                    --orca-muted-foreground: {muted}; --orca-border: {border}; }}
            """
            )
            page.screenshot(path=folder / f"{view}-{theme}.png", animations="disabled")


def run(folder):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for check in [
            first_use,
            curated_prompts,
            curated_import,
            partial_import_and_retry,
            independent_libraries,
            curated_limits,
            curated_navigation,
            examples_and_density,
            keyboard_and_templates,
            editing_and_recovery,
            import_and_preview,
            edit_imported_body,
            concurrent_edit,
            long_list,
            tag_ordering,
            overflowing_tags,
            ranked_search,
            duplicate_prompt,
            pinned_ordering,
            remote_pin_restore,
            screenshots,
        ]:
            if check is screenshots and folder is None:
                continue
            page = browser.new_page(
                viewport={"width": 280, "height": 540}, device_scale_factor=2
            )
            errors = []
            page.on("pageerror", lambda err, log=errors: log.append(err))
            page.set_default_timeout(3000)
            page.route("**/*", serve_panel)
            page.add_init_script(HOST)
            page.goto(URL)
            if check is screenshots:
                screenshots(page, folder)
            else:
                check(page)
            assert not errors, errors
            page.close()
            print("OK", check.__name__)
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--screenshots", type=Path)
    run(parser.parse_args().screenshots)
