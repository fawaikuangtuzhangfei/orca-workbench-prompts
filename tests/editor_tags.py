"""Run `python tests/editor_tags.py` for offline editor tag interactions."""

from panel_ui import (
    HOST,
    URL,
    assert_fits,
    library,
    prompt_row,
    seed,
    serve_panel,
    tool,
)
from playwright.sync_api import expect, sync_playwright


def exercise(page):
    imported = ["SQL, Postgres", "JSON，YAML", "甲\n乙", "<img src=x>", "jAvA"]
    tags = [f"标签{i:02}" for i in range(30)]
    long_name = "很长的标签" * 20
    seed(
        page,
        library(
            ("编辑目标", "正文\r\n第二行", imported),
            ("其它提示词", "测试", ["Java", *tags, long_name]),
        ),
        via_file=True,
    )
    order = [*reversed(tags), long_name, *imported]
    page.evaluate("order => orca.storage.set('tagOrder', order)", order)
    page.reload()
    expect(page.locator("#tags-list button").nth(1)).to_have_text(tags[-1])
    prompt_row(page, 2).locator("[data-action=copy]").click()
    page.wait_for_function("fixture.saves === 1")
    prompt_row(page, 1).locator("[data-action=edit]").click()
    chips = page.locator("#selected-tags button")
    query = page.locator("#tags")
    options = page.locator("#suggestions [role=option]")
    assert chips.all_text_contents() == imported
    query.click()
    # Newer copy may change the first spelling, but not selection or order.
    expect(options).to_have_text([*order[:-1], "Java"])
    expect(options.last).to_have_attribute("aria-selected", "true")
    expect(page.locator("#editor-tags img")).to_have_count(0)
    query.fill("00")
    query.press("Enter")
    expect(query).to_be_focused()
    query.press("ArrowDown")
    query.press("Enter")
    assert chips.all_text_contents() == [*imported, tags[0], tags[-1]]
    expect(options.first).to_have_attribute("aria-selected", "true")
    options.first.click()
    expect(options.first).to_have_attribute("aria-selected", "false")
    query.fill("很长")
    options.first.click()
    assert_fits(page)
    assert page.evaluate("""['content', 'tag-input', 'suggestions'].every(id => {
        const el = document.getElementById(id)
        return el.scrollWidth <= el.clientWidth + 1
    })""")
    chips.last.click()
    expect(query).to_be_focused()

    query.dispatch_event("compositionstart")
    query.fill("性能")
    # Keep guarding until compositionend even if a keystroke lacks isComposing.
    query.dispatch_event("keydown", {"key": "Enter"})
    query.dispatch_event("keydown", {"key": "Enter", "isComposing": True})
    # Keep the next interactions inside the IME guard even on slow CI hosts.
    page.evaluate(
        "() => { const now = performance.now(); performance.now = () => now }"
    )
    query.dispatch_event("compositionend")
    query.dispatch_event("keydown", {"key": "Enter", "keyCode": 229})
    expect(query).to_have_value("性能")
    assert chips.all_text_contents() == [*imported, tags[0]]
    page.get_by_role("option", name="新建「性能」").click()
    query.fill("单测")
    query.press("Enter")
    page.evaluate("delete performance.now")
    expect(chips.last).to_have_text("单测")
    query.fill("标签")
    expect(page.get_by_role("option", name="新建「标签」")).to_be_in_viewport(
        ratio=0.95
    )
    query.evaluate("""input => {
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/plain', ' java, API，api，，性能, 开发 ')
        input.dispatchEvent(new ClipboardEvent('paste', {clipboardData, cancelable: true}))
    }""")
    expected = [*imported, tags[0], "性能", "单测", "API", "开发"]
    assert chips.all_text_contents() == expected
    expect(query).to_have_value("标签")
    query.press("Control+Enter")
    expect(query).to_be_focused()
    expect(page.locator("#tag-help")).to_contain_text("请确认")
    assert page.evaluate("fixture.saves") == 1
    page.locator("#save").click()
    expect(page.locator("#tag-help")).to_contain_text("请确认")
    expect(query).to_be_focused()
    expect(query).to_have_value("标签")
    page.locator("#cancel").click()
    page.locator("#keep").click()
    expect(query).to_have_value("标签")
    query.press("Escape")
    expect(query).to_have_value("")
    expect(page.locator("#suggestions")).to_be_hidden()
    assert page.evaluate("fixture.saves") == 1
    query.press("ArrowDown")
    expect(page.locator("#suggestions")).to_be_visible()
    query.press("Control+Enter")
    tool(page, "#export")
    saved = page.evaluate("fixture.backup.items.find(item => item.id === 1)")
    assert saved["tags"] == expected
    assert saved["body"] == "正文\r\n第二行"

    prompt_row(page, 2).locator("[data-action=edit]").click()
    query.click()
    expect(query).to_be_in_viewport(ratio=0.95)
    expect(options.first).to_have_text(tags[-1])
    query.fill("未确认")
    page.locator("#cancel").click()
    page.locator("#drop").click()
    assert page.evaluate("fixture.saves") == 2


def main():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for width, theme in [(250, "light"), (320, "dark")]:
            page = browser.new_page(viewport={"width": width, "height": 540})
            page.set_default_timeout(4000)
            errors = []
            page.on("pageerror", lambda error, log=errors: log.append(error))
            page.route("**/*", serve_panel)
            page.add_init_script(HOST)
            if theme == "dark":
                page.add_init_script("""document.addEventListener('DOMContentLoaded', () => {
                    const root = document.documentElement
                    root.className = 'dark'
                    root.style.cssText = '--orca-background:#1c1e23;--orca-foreground:#e5e7eb;--orca-muted-foreground:#a4aab5;--orca-border:#363941'
                })""")
            page.goto(URL)
            exercise(page)
            assert not errors, errors
            page.close()
            print("OK editor tags", width, theme)
        browser.close()


if __name__ == "__main__":
    main()
