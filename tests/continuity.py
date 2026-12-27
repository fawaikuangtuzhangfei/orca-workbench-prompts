"""Exercise consecutive searches, IME commits and quick-fill returns with fake data."""

from panel_ui import HOST, ROWS, URL, library, prompt_row, seed, serve_panel
from playwright.sync_api import expect, sync_playwright


def selected_text(input_box):
    return input_box.evaluate(
        "el => el.value.slice(el.selectionStart, el.selectionEnd)"
    )


def consecutive(page):
    search = page.locator("#search")
    search.fill("Item")
    search.press("ArrowDown")
    expect(page.locator("#list .selected")).to_have_attribute("data-id", "2")
    search.press("Enter")
    assert page.evaluate("fixture.copies.splice(0)") == ["Plain 2"]
    expect(search).to_be_focused()
    assert selected_text(search) == "Item"
    # A later host echo should not reset the selection to the first item.
    page.wait_for_function("JSON.parse(sessionStorage.library).data.items[0].id === 2")
    page.evaluate("""async () => {
      const head = await orca.storage.get('library')
      head.revision = '9-8-7-6'
      head.data.items[2].title = 'Item renamed'
      await orca.storage.set('library', head)
    }""")
    expect(prompt_row(page, 3)).to_contain_text("Item renamed")
    expect(page.locator("#list .selected")).to_have_attribute("data-id", "2")
    assert selected_text(search) == "Item"
    page.keyboard.type("Template")
    expect(search).to_have_value("Template")
    search.press("Enter")
    expect(page.locator(".field-value").first).to_be_focused()
    assert page.evaluate("fixture.copies") == []
    page.keyboard.press("Escape")
    expect(search).to_be_focused()
    page.locator('#list [data-action="copy"]').click()
    assert page.evaluate("fixture.copies.splice(0)") == ["Review {{scope}} in {{repo}}"]
    expect(page.locator('#list [data-action="copy"]')).to_be_focused()

    page.evaluate("fixture.denyCopy = true")
    search.fill("Item")
    search.press("Enter")
    expect(page.locator("#manual")).to_be_focused()
    assert not selected_text(search)
    page.locator("#done").click()
    expect(search).to_be_focused()
    page.evaluate("fixture.denyCopy = false")
    search.press("Enter")
    assert page.evaluate("fixture.copies.splice(0)") == ["Plain 1"]
    page.keyboard.type("/src")
    expect(search).to_have_value("/src")


def composition(page):
    search = page.locator("#search")
    search.fill("Item")
    # A missing isComposing flag and a final candidate key just after the
    # compositionend event must not copy the previous row or open a template.
    search.evaluate("""input => {
      const send = event => input.dispatchEvent(event)
      const enter = () => send(new KeyboardEvent('keydown', {key:'Enter',bubbles:true}))
      send(new CompositionEvent('compositionstart', {bubbles:true}))
      input.value = 'Template'
      send(new InputEvent('input', {bubbles:true}))
      enter()
      send(new CompositionEvent('compositionend', {bubbles:true}))
      enter()
      send(new KeyboardEvent('keyup', {key:'Enter',bubbles:true}))
    }""")
    expect(search).to_be_focused()
    expect(page.locator(ROWS)).to_have_count(1)
    assert page.evaluate("fixture.copies") == []
    search.press("Enter")
    field = page.locator(".field-value").first
    expect(field).to_be_focused()
    field.fill("Notes")
    page.locator(".field-value").last.fill("Docs")
    field.press("Control+Enter")
    expect(field).to_be_focused()
    expect(field).to_have_value("Notes")
    assert page.evaluate("fixture.copies.splice(0)") == ["Review Notes in Docs"]
    field.press("Escape")


def quick_return(page, english):
    search = page.locator("#search")
    search.fill("")
    page.locator("#manage-tags").click()
    tag = page.locator("#tag-search")
    tag.dispatch_event("compositionstart")
    tag.fill("QA")
    tag.press("Escape")
    expect(tag).to_be_focused()
    tag.evaluate("""el => {
      el.dispatchEvent(new CompositionEvent('compositionend', {bubbles:true}))
      el.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',bubbles:true}))
      el.dispatchEvent(new KeyboardEvent('keyup', {key:'Enter',bubbles:true}))
    }""")
    expect(tag).to_be_focused()
    tag.press("Enter")
    expect(page.locator("#tags-list [aria-pressed=true]")).to_have_text("QA")
    search.fill("Item")
    for _ in range(13):
        search.press("ArrowDown")
    top = page.locator("#list").evaluate("list => list.scrollTop")
    assert top > 0
    active_id = page.locator("#list .selected").get_attribute("data-id")
    page.evaluate("orca.storage.set('quickSlots',[40,...Array(8).fill(null)])")
    search.press("Alt+q")
    page.locator("#quick-search").fill("Template")
    page.keyboard.press("Enter")
    fields = page.locator(".field-value")
    submit = page.locator("#copy-preview")
    expect(submit).to_have_text("Copy & return" if english else "复制并返回")
    expect(submit).to_be_disabled()
    fields.first.fill("input")
    fields.first.press("Control+Enter")
    expect(fields.first).to_be_focused()
    fields.last.fill("orders")
    page.evaluate("fixture.denyCopy = true")
    submit.click()
    expect(page.locator("#manual")).to_have_value("Review input in orders")
    page.locator("#done").click()
    expect(fields.first).to_have_value("input")
    expect(fields.last).to_have_value("orders")
    assert page.evaluate("fixture.copies") == []
    page.evaluate("fixture.denyCopy = false")
    fields.first.press("Control+Enter")
    expect(search).to_be_focused()
    expect(search).to_have_value("Item")
    expect(page.locator("#tags-list [aria-pressed=true]")).to_have_text("QA")
    expect(page.locator("#list .selected")).to_have_attribute("data-id", active_id)
    assert page.locator("#list").evaluate("list => list.scrollTop") == top
    expect(page.locator("#notice")).to_be_visible()
    assert page.evaluate("fixture.copies.splice(0)") == ["Review input in orders"]
    assert "Review input in orders" not in page.evaluate("sessionStorage.library")
    search.press("Alt+1")
    expect(fields.first).to_be_focused()
    page.keyboard.press("Escape")
    expect(page.locator("#list .selected")).to_have_attribute("data-id", active_id)
    assert page.locator("#list").evaluate("list => list.scrollTop") == top
    search.press("Escape")
    expect(search).to_have_value("")
    expect(page.locator("#tags-list [aria-pressed=true]")).to_have_text("QA")
    search.fill("  ")
    search.press("Escape")
    expect(search).to_have_value("")
    expect(page.locator(ROWS)).to_have_count(40)


def stale_selection_and_hold(page):
    search = page.locator("#search")
    search.fill("Item")
    search.press("ArrowDown")
    current = page.locator("#list .selected")
    removed = int(current.get_attribute("data-id"))
    page.evaluate(
        """async id => {
      const head = await orca.storage.get('library')
      head.revision = '5-5-7-7'
      head.data.items = head.data.items.filter(item => item.id !== id)
      await orca.storage.set('library', head)
    }""",
        removed,
    )
    expect(prompt_row(page, removed)).to_have_count(0)
    expect(current).to_have_count(0)
    expect(page.locator("#enter-hint")).to_be_hidden()
    expect(page.locator("#select-hint")).to_be_visible()
    search.press("Enter")
    assert page.evaluate("fixture.copies") == []
    search.press("ArrowDown")
    expect(current).to_have_count(1)
    expect(page.locator("#enter-hint")).to_be_visible()
    body = current.locator(".excerpt").inner_text()
    search.press("Enter")
    assert page.evaluate("fixture.copies.splice(0)") == [body]

    # A held key follows focus into the first textarea. Only a fresh press
    # should start a new line there.
    search.fill("Template")
    for _ in range(3):
        page.keyboard.down("Enter")
    page.keyboard.up("Enter")
    field = page.locator(".field-value").first
    expect(field).to_be_focused()
    expect(field).to_have_value("")
    field.press("Enter")
    expect(field).to_have_value("\n")
    assert page.evaluate("fixture.copies") == []


def run():
    data = library(
        *[(f"Item {i}", f"Plain {i}", ["QA"]) for i in range(1, 40)],
        ("Template", "Review {{scope}} in {{repo}}", ["Dev"]),
    )
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for lang in ("zh-CN", "en-US"):
            page = browser.new_page(viewport={"width": 280, "height": 450})
            page.set_default_timeout(3500)
            errors = []
            page.on("pageerror", lambda error, log=errors: log.append(error))
            page.route("**/*", serve_panel)
            page.add_init_script(HOST.replace("zh-CN", lang))
            page.goto(URL)
            seed(page, data)
            consecutive(page)
            composition(page)
            quick_return(page, lang == "en-US")
            stale_selection_and_hold(page)
            assert not errors, errors
            page.close()
            print("OK search continuity, IME and quick return", lang)
        browser.close()


if __name__ == "__main__":
    run()
