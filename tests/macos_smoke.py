"""Run with `python -B tests/macos_smoke.py` in a Playwright Chromium installation.

Exercises the host OS keyboard mappings and Chromium's headless clipboard.
Orca storage is simulated. No desktop browser or Orca session is needed.
"""

import sys

from panel_ui import ROWS, SOURCE_TAG, STORAGE_HOST, URL, serve_panel
from playwright.sync_api import expect, sync_playwright

MAC = sys.platform == "darwin"
SHORTCUT = "Meta+Enter" if MAC else "Control+Enter"
MOD = "⌘" if MAC else "Ctrl+"


def check_copy(page, count, expected):
    # Only inspect the isolated browser buffer after the panel handled a
    # browser-generated copy event. Never print clipboard contents on failure.
    assert page.evaluate("fixture.trustedCopies") == count
    assert page.evaluate(
        r"""async expected => {
          const text = await navigator.clipboard.readText()
          return text.replace(/\r\n/g, '\n') === expected
        }""",
        expected,
    ), "Headless clipboard did not match the synthetic prompt"


def exercise(page):
    title = "追踪调用链"
    prompt = "  检查 {{方法}} 的调用链。\n\n列出 {{方法}} 的参数。  "
    expect(page.locator("#copy-keys")).to_have_text(MOD + "C")
    expect(page.locator(".save-keys")).to_have_text(MOD + "Enter")
    page.locator("#new").click()
    expect(page.locator("#save")).to_have_attribute("title", MOD + "Enter")
    page.locator("#title").fill(title)
    page.locator("#body").fill(prompt)
    page.keyboard.press(SHORTCUT)
    row = page.locator(ROWS).filter(has_text=title)
    copy = row.locator('[data-action="copy"]')
    expect(copy).to_be_focused()
    copy.click()
    check_copy(page, 1, prompt)
    expect(copy).to_be_focused()

    pin = row.locator('[data-action="pin"]')
    pin.click()
    expect(pin).to_have_attribute("aria-pressed", "true")
    expect(pin).to_be_focused()
    page.keyboard.press("/")
    search = page.locator("#search")
    expect(search).to_be_focused()
    search.fill("参数")
    search.press("Shift+Enter")
    field = page.locator(".field-value")
    expect(field).to_be_focused()
    field.fill("OrderService.cancel")
    page.keyboard.press(SHORTCUT)
    check_copy(page, 2, prompt.replace("{{方法}}", "OrderService.cancel"))
    expect(field).to_be_focused()
    page.keyboard.press("Escape")
    expect(search).to_have_value("参数")

    page.reload()
    expect(pin).to_have_attribute("aria-pressed", "true")
    expect(search).to_be_focused()
    search.press("Enter")
    expect(field).to_be_focused()
    assert page.evaluate("fixture.trustedCopies") == 0
    page.keyboard.press("Escape")
    expect(search).to_be_focused()
    copy.click()
    check_copy(page, 1, prompt)
    expect(copy).to_be_focused()

    page.locator("#featured").click()
    page.keyboard.press("End")
    page.keyboard.press("Enter")
    curated = page.locator("#preview").text_content()
    assert "100" in curated and "{{" not in curated
    page.locator("#copy-preview").click()
    check_copy(page, 2, curated)
    page.locator("#source").click()
    check_copy(page, 3, "https://x.com/Khazix0918/status/2130126462825243134")
    page.keyboard.press("Escape")
    page.locator("#sample-list .sample-copy").last.click()
    check_copy(page, 4, curated)
    page.keyboard.press("Escape")
    expect(row).to_be_visible()

    page.locator("#featured").click()
    page.locator("#import-curated").press("Enter")
    expect(page.locator("#tags-list [aria-pressed=true]")).to_have_text(SOURCE_TAG)
    expect(page.locator(ROWS)).to_have_count(11)
    check_copy(page, 4, curated)
    page.locator("#tags-list").get_by_text("全部", exact=True).click()
    expect(page.locator(ROWS)).to_have_count(12)
    expect(row).to_be_visible()

    page.locator("#manage-tags").click()
    expect(page.locator("#tag-search")).to_be_focused()
    page.locator("#tag-search").fill("性能")
    page.locator("#tag-options .tag-first").click()
    page.keyboard.press("Escape")
    expect(page.locator("#tags-list button").nth(1)).to_have_text("性能")

    expect(page.locator(ROWS).first).to_contain_text(title)
    second = page.locator(ROWS).nth(1)
    item_id = second.get_attribute("data-id")
    imported_row = page.locator(f'{ROWS}[data-id="{item_id}"]')
    imported_row.locator('[data-action="pin"]').click()
    expect(second).to_have_attribute("data-id", item_id)
    move = imported_row.locator('[data-action="move"]')
    move.press("Home")
    expect(move).to_be_focused()
    expect(page.locator(ROWS).first).to_have_attribute("data-id", item_id)
    page.keyboard.press("/")
    search.press("ArrowDown")
    search.press("Enter")
    expect(field).to_be_focused()
    check_copy(page, 4, curated)
    field.fill("Service.cancel")
    page.keyboard.press(SHORTCUT)
    check_copy(page, 5, prompt.replace("{{方法}}", "Service.cancel"))
    expect(field).to_be_focused()
    page.keyboard.press("Escape")
    expect(search).to_be_focused()
    page.reload()
    expect(page.locator("#tags-list button").nth(1)).to_have_text("性能")
    expect(page.locator(ROWS).first).to_have_attribute("data-id", item_id)
    expect(page.locator(ROWS).nth(1)).to_contain_text(title)

    search.fill("第一性原理")
    expect(page.locator(ROWS).first.locator(".row-title")).to_have_text(
        "第一性原理找根因"
    )
    expect(page.locator('[data-action="move"]')).to_have_count(0)
    search.fill(title)
    row.locator(".row-title").click()
    page.locator("#prompt-tools").click()
    page.keyboard.press("Enter")
    expect(page.locator("#title")).to_be_focused()
    page.locator("#tags").fill("性能")
    page.keyboard.press("Enter")
    expect(page.locator("#selected-tags button")).to_have_text(["性能"])
    page.keyboard.press(SHORTCUT)
    expect(page.locator(ROWS)).to_have_count(2)
    expect(page.locator(ROWS).last).to_contain_text(title + "（副本）")
    # After the reload, neither saving a copy nor picking a tag touches the clipboard.
    assert page.evaluate("fixture.trustedCopies") == 0

    # Run through a real keyboard event and clipboard write on both platforms.
    original = page.locator(ROWS).first.get_attribute("data-id")
    page.evaluate(
        """id => sessionStorage.setItem('quickSlots',
            JSON.stringify([null, null, id, ...Array(6).fill(null)]))""",
        int(original),
    )
    page.reload()
    expect(search).to_be_focused()
    page.keyboard.press("Alt+q")
    expect(page.locator("#quick-search")).to_be_focused()
    page.keyboard.press("Escape")
    page.keyboard.press("Alt+3")
    expect(field).to_be_focused()
    assert page.evaluate("fixture.trustedCopies") == 0
    field.fill("Service.run")
    page.keyboard.press(SHORTCUT)
    check_copy(page, 1, prompt.replace("{{方法}}", "Service.run"))
    expect(search).to_be_focused()
    expect(page.locator("#notice")).to_be_visible()


def main():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 320, "height": 560})
        context.route("**/*", serve_panel)
        context.grant_permissions(["clipboard-read"], origin=URL)
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda err: errors.append(err))
        page.add_init_script(
            STORAGE_HOST
            + """
            fixture.trustedCopies = 0
            document.addEventListener('copy', event => {
              if (event.isTrusted && event.defaultPrevented) fixture.trustedCopies++
            })
            """
        )
        page.goto(URL)
        exercise(page)
        assert not errors, errors
        print(
            f"OK {sys.platform} Chromium {browser.version} {SHORTCUT} and copy readback"
        )
        browser.close()


if __name__ == "__main__":
    main()
