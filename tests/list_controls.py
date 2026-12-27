"""Exercise the narrow list's numbered shortcuts and context-specific keyboard hints."""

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


def set_slots(page, *ids):
    page.evaluate(
        "slots => orca.storage.set('quickSlots', slots)",
        list(ids) + [None] * (9 - len(ids)),
    )


def badge(page, prompt_id, number):
    row = prompt_row(page, prompt_id)
    key = row.locator(".row-shortcut")
    if not number:
        expect(key).to_have_count(0)
        expect(row.locator("[aria-keyshortcuts^='Alt+']")).to_have_count(0)
        return
    prefix = page.evaluate("/Mac|iPhone|iPad/.test(navigator.platform) ? '⌥' : 'Alt+'")
    expect(key).to_have_attribute("title", prefix + str(number))
    expect(key).to_be_visible()
    expect(row.locator(".row-title")).to_have_attribute(
        "aria-describedby", f"shortcut-{prompt_id}"
    )
    expect(row.locator(".row-title")).to_have_accessible_description(
        prefix + str(number)
    )
    action = "fill" if prompt_id == 1 else "copy"
    expect(row.locator(f'[data-action="{action}"]')).to_have_attribute(
        "aria-keyshortcuts", f"Alt+{number}"
    )
    assert row.locator(".row-title").bounding_box()["width"] >= 68
    assert row.evaluate("el => el.scrollWidth <= el.clientWidth")


def exercise(page, english):
    data = library(
        ("Review changes in this module", "Review {{module}}.", ["Team", "Code"]),
        ("Review the plan", "Review the requirements.", ["Team"]),
        ("Write a report", "Describe the outcomes.", ["Other"]),
    )
    data["items"][1]["pinned"] = True
    seed(page, data)
    set_slots(page, None, 1, 2)
    first = prompt_row(page, 1)
    copy = first.locator('[data-action="copy"]')
    label = "Copy original with placeholders" if english else "复制原文（保留填空标记）"
    expect(copy).to_have_attribute("title", label)
    expect(copy).to_have_accessible_name(label)
    expect(prompt_row(page, 2).locator('[data-action="copy"]')).to_have_accessible_name(
        "Copy prompt" if english else "复制正文"
    )
    badge(page, 1, 2)
    badge(page, 2, 3)
    badge(page, 3, None)
    assert_fits(page)
    copy.click()
    assert page.evaluate("fixture.copies.pop()") == data["items"][0]["body"]
    expect(page.locator("#enter-hint")).to_be_hidden()
    expect(page.locator("#notice")).to_be_visible()
    assert page.locator("#notice").evaluate(
        """toast => toast.getBoundingClientRect().bottom <=
            document.getElementById('shortcuts').getBoundingClientRect().top"""
    )

    # All controls are present: handle, title, shortcut, fill, pin, edit, copy.
    page.locator("#compact").click()
    badge(page, 1, 2)
    assert_fits(page)
    grip = first.locator(".grip")
    grip.press("End")
    expect(grip).to_be_focused()
    expect(page.locator("#list .row").first).to_have_attribute("data-id", "2")
    set_slots(page, 2, 1)
    badge(page, 1, 2)
    badge(page, 2, 1)
    expect(grip).to_be_focused()
    expect(page.locator("#enter-hint")).to_be_hidden()

    search = page.locator("#search")
    page.locator("#tags-list button").get_by_text("Team", exact=True).click()
    page.keyboard.press("/")
    search.fill("Review")
    expect(page.locator("#enter-hint")).to_be_visible()
    action = page.locator("#enter-action")
    esc = page.locator("#escape-action")
    expect(action).to_have_text("Copy" if english else "复制")
    expect(esc).to_have_text("Clear search" if english else "清空搜索")
    search.press("ArrowDown")
    expect(action).to_have_text("Fill in" if english else "填空")
    expect(page.locator("#search-status")).to_contain_text(data["items"][0]["title"])
    assert_fits(page)
    assert page.locator("#shortcuts").evaluate("el => el.scrollWidth <= el.clientWidth")
    assert page.locator("#shortcuts").bounding_box()["height"] < 40
    search.fill("unmatched")
    expect(page.locator("#enter-hint")).to_be_hidden()
    expect(esc).to_be_visible()
    search.press("Escape")
    expect(esc).to_have_text("All tags" if english else "全部标签")
    search.press("Escape")
    expect(esc).to_be_hidden()

    # Local deletion temporarily hides a slot. It never transfers to another ID.
    first.locator('[data-action="edit"]').click()
    page.locator("#remove").click()
    expect(first).to_have_count(0)
    badge(page, 2, 1)
    page.locator("#undo").click()
    badge(page, 1, 2)
    expect(copy).to_be_focused()

    # A failed read hides stale hints. A successful refresh restores them.
    page.evaluate("""async () => {
      const get = orca.storage.get
      orca.storage.get = async key => {
        if (key !== 'quickSlots') return get(key)
        orca.storage.get = get
        throw Error('Temporary read failure')
      }
      await orca.storage.set('quickSlots', await get('quickSlots'))
    }""")
    expect(page.locator("#list .row-shortcut")).to_have_count(0)
    expect(copy).to_be_focused()
    set_slots(page, 1, None, 2)
    badge(page, 1, 1)
    badge(page, 2, 3)
    expect(copy).to_be_focused()
    page.evaluate("""async () => {
      const head = await orca.storage.get('library')
      head.revision = '1-2-3-4'
      head.data.items = head.data.items.filter(item => item.id !== 1)
      await orca.storage.set('library', head)
    }""")
    expect(first).to_have_count(0)
    badge(page, 2, 3)
    badge(page, 3, None)
    assert page.evaluate("fixture.copies") == []
    tool(page, "#help")
    guide = page.locator("#guide")
    expect(guide).to_contain_text("Copy & return" if english else "复制并返回")
    expect(guide).to_contain_text("Shift+Enter")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for locale in ["en-US", "zh-CN"]:
            page = browser.new_page(viewport={"width": 250, "height": 520})
            page.set_default_timeout(3500)
            errors = []
            page.on("pageerror", lambda err, log=errors: log.append(err))
            page.route("**/*", serve_panel)
            page.add_init_script(HOST.replace("'zh-CN'", repr(locale)))
            page.goto(URL)
            if locale == "zh-CN":
                page.evaluate("document.documentElement.classList.add('dark')")
                page.add_style_tag(
                    content=":root { --orca-background:#1e2027; --orca-foreground:#efefef; --orca-muted-foreground:#afb2bb; --orca-border:#363941 }"
                )
            exercise(page, locale == "en-US")
            assert not errors, errors
            page.close()
            print("OK list shortcuts and action hints", locale, "250px")
        browser.close()
