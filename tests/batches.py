"""Check deep navigation and reordering without eagerly drawing the whole library."""

import json

from panel_ui import HOST, ROWS, URL, library, prompt_row, serve_panel, tool
from playwright.sync_api import expect, sync_playwright

COUNT = 600
PINS = 120
HANDLE = '[data-action="move"]'


def populate(page):
    data = library(
        *((f"Task {i:04}", f"Body {i}", ["Review"]) for i in range(1, COUNT + 1))
    )
    for item in data["items"][:PINS]:
        item["pinned"] = True
    tool(page, "#import")
    page.locator("#import-json").fill(json.dumps(data))
    page.locator("#merge").click()
    expect(page.locator("#count")).to_have_text(str(COUNT))
    expect(page.locator(ROWS).first).to_be_visible()
    assert 1 < page.locator(ROWS).count() < PINS


def scroll_to_end(scroller):
    for _ in range(20):
        length = scroller.locator(":scope > *").count()
        if length == COUNT:
            break
        scroller.evaluate("el => { el.scrollTop = el.scrollHeight }")
        expect(scroller.locator(":scope > *").nth(length)).to_be_attached()
    assert scroller.evaluate(
        "el => Array.from(el.children, row => Number(row.dataset.id))"
    ) == list(range(1, COUNT + 1))


def quick_results(page):
    page.locator("#quick").click()
    search = page.locator("#quick-search")
    expect(search).to_be_focused()
    rows = page.locator(".quick-row")
    assert rows.count() < PINS
    scroll_to_end(page.locator("#quick-results"))
    search.fill("Task")
    for _ in range(140):
        page.keyboard.press("ArrowDown")
    selected = rows.nth(140)
    expect(selected).to_be_in_viewport()
    expect(page.locator(".quick-selection")).to_contain_text("141 / 600")
    page.keyboard.press("Tab")
    expect(selected.locator(".quick-assign")).to_be_focused()
    page.keyboard.press("Enter")
    expect(page.locator(".quick-label")).to_have_text("Task 0141")
    page.keyboard.press("Escape")
    expect(search).to_be_focused()
    expect(selected).to_be_in_viewport()
    expect(selected).to_have_attribute("data-id", "141")
    page.keyboard.press("Enter")
    assert page.evaluate("fixture.copies.splice(0)") == ["Body 141"]

    # Composition can produce input and keydown events without isComposing.
    page.locator("#quick").click()
    search.dispatch_event("compositionstart")
    page.keyboard.press("Escape")
    expect(search).to_be_focused()
    search.evaluate("""input => {
      const send = e => input.dispatchEvent(e)
      const enter = () => send(new KeyboardEvent('keydown', {key:'Enter', bubbles:true}))
      input.value = '0599'
      send(new InputEvent('input', {bubbles:true}))
      enter()
      send(new CompositionEvent('compositionend', {bubbles:true}))
      enter()
      send(new KeyboardEvent('keyup', {key:'Enter', bubbles:true}))
    }""")
    expect(search).to_be_focused()
    expect(rows).to_have_count(1)
    expect(rows.first).to_have_attribute("data-id", "599")
    assert page.evaluate("fixture.copies") == []
    page.keyboard.press("Escape")
    expect(page.locator("#quick-dialog")).to_be_hidden()


def deep_navigation(page):
    search = page.locator("#search")
    search.fill("Task")
    rows = page.locator(ROWS)
    length = rows.count()
    assert length < PINS
    # Tab must reach the next row even when focus itself did not cause scrolling.
    rows.last.locator('[data-action="copy"]').evaluate(
        "el => el.focus({ preventScroll: true })"
    )
    page.keyboard.press("Tab")
    expect(rows.nth(length).locator(".row-title")).to_be_focused()
    search.focus()
    for _ in range(199):
        page.keyboard.press("ArrowDown")
    deep = prompt_row(page, 200)
    expect(deep).to_be_in_viewport()
    expect(page.locator("#list .selected")).to_have_attribute("data-id", "200")
    scroller = page.locator("#list")
    top = scroller.evaluate("el => el.scrollTop")
    deep.locator(".row-title").click()
    page.keyboard.press("Escape")
    expect(deep.locator(".row-title")).to_be_focused()
    assert scroller.evaluate("el => el.scrollTop") == top
    deep.locator('[data-action="edit"]').click()
    page.locator("#title").fill("Task 0200 updated")
    page.locator("#save").click()
    expect(deep.locator('[data-action="copy"]')).to_be_focused()
    expect(deep).to_be_in_viewport()
    search.fill("absent")
    expect(rows).to_have_count(0)
    page.keyboard.press("Escape")


def reorder(page):
    first = prompt_row(page, 1).locator(HANDLE)
    first.press("End")
    expect(page.locator(ROWS).nth(PINS - 1)).to_have_attribute("data-id", "1")
    expect(first).to_be_in_viewport()
    first.press("Home")
    expect(page.locator(ROWS).first).to_have_attribute("data-id", "1")
    page.reload()
    expect(first).to_be_in_viewport()
    target = prompt_row(page, PINS)
    expect(target).to_have_count(0)
    # Capture the pointer before scrolling to a target outside the first batch.
    first.hover()
    page.mouse.down()
    target.evaluate("el => el.scrollIntoView({block:'center'})")
    bounds = target.bounding_box()
    page.mouse.move(bounds["x"] + 60, bounds["y"] + bounds["height"] * 0.25)
    page.mouse.up()
    expect(page.locator(ROWS).nth(PINS - 2)).to_have_attribute("data-id", "1")
    expect(first).to_be_in_viewport()
    assert page.evaluate("fixture.copies") == []


def tall_pane(page):
    page.locator("#compact").click()
    page.locator("#search").fill("Task")
    assert page.locator(ROWS).count() < PINS
    page.set_viewport_size({"width": 320, "height": 4000})
    page.wait_for_function(
        """() => {
          const list = document.getElementById('list')
          return list.clientHeight > 3000 && list.scrollHeight > list.clientHeight
        }"""
    )
    # Replacing results at the same height may not trigger a ResizeObserver.
    page.locator("#search").fill("Body")
    assert page.locator("#list").evaluate("el => el.scrollHeight > el.clientHeight")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page(viewport={"width": 320, "height": 560})
        errors = []
        page.on("pageerror", lambda err: errors.append(err))
        page.set_default_timeout(4000)
        page.route("**/*", serve_panel)
        page.add_init_script(HOST.replace("zh-CN", "en-US"))
        page.goto(URL)
        populate(page)
        scroll_to_end(page.locator("#list"))
        for test in [quick_results, deep_navigation, reorder, tall_pane]:
            test(page)
            assert not errors, errors
            print("OK", test.__name__)
        browser.close()
