"""Panel-scoped shortcuts with offline fixtures, including storage and IME changes."""

from panel_ui import HOST, URL, assert_fits, library, prompt_row, seed, serve_panel
from playwright.sync_api import expect, sync_playwright

DATA = library(
    ("Pinned", "Review this as a team.", ["QA"]),
    ("Review", "  Copy this.\r\n", ["Code"]),
    ("Review a PR", "Check {{branch}} against {{branch}}.", ["QA"]),
    ("Archived", "An unrelated note.", ["Notes"]),
)


def assignment(page, prompt_id, number):
    page.locator(f'.quick-row[data-id="{prompt_id}"] .quick-assign').click()
    page.locator(f'#quick-slots button[data-slot="{number}"]').click()


def shortcuts(page):
    return page.evaluate("orca.storage.get('quickSlots')")


def exercise(page):
    seed(page, DATA)
    main = page.locator("#search")
    main.fill("Archived")
    main.press("Alt+q")
    search = page.locator("#quick-search")
    expect(search).to_be_focused()
    search.fill("Review")
    rows = page.locator(".quick-row")
    expect(rows).to_have_count(3)
    expect(rows.first).to_have_attribute("data-id", "2")
    search.press("Tab")
    expect(rows.first.locator(".quick-assign")).to_be_focused()
    page.keyboard.press("Shift+Tab")
    expect(search).to_be_focused()
    search.press("ArrowDown")
    search.press("Tab")
    expect(rows.nth(1).locator(".quick-assign")).to_be_focused()
    page.keyboard.press("Shift+Tab")
    expect(search).to_be_focused()
    search.press("ArrowUp")
    search.press("Tab")
    page.keyboard.press("Enter")
    expect(page.locator("#quick-slots")).to_be_visible()
    assert_fits(page)
    page.locator('[data-slot="3"]').click()
    expect(search).to_be_focused()
    assignment(page, 3, 8)
    expect(search).to_be_focused()
    assert shortcuts(page) == [None, None, 2, None, None, None, None, 3, None]
    assignment(page, 1, 8)
    expect(page.locator("#quick-replace")).to_be_visible()
    assert_fits(page)
    for _ in range(3):
        page.keyboard.press("Escape")
    expect(main).to_be_focused()
    expect(main).to_have_value("Archived")
    assert shortcuts(page)[7] == 3
    assert page.evaluate("fixture.copies") == []

    # No double copy while repeating a shortcut, composing, or pressing AltGr.
    page.evaluate("""() => {
      const el = document.querySelector('#search')
      const send = extra => el.dispatchEvent(new KeyboardEvent('keydown', {
        code: 'Digit3', key: '3', altKey: true, bubbles: true, ...extra
      }))
      send({repeat: true})
      send({isComposing: true})
      send({modifierAltGraph: true})
      send({ctrlKey: true})
      el.dispatchEvent(new CompositionEvent('compositionstart', {bubbles: true}))
      send({})
      el.dispatchEvent(new CompositionEvent('compositionend', {bubbles: true}))
    }""")
    main.press("Alt+1")
    assert page.evaluate("fixture.copies") == []
    # Suspend a remote preference reload. Previous assignments must not fire.
    page.evaluate("""async () => {
      const original = orca.storage.get
      orca.storage.get = key => key !== 'quickSlots' ? original(key) : new Promise(resolve => {
        fixture.release = () => { orca.storage.get = original; resolve(original(key)) }
      })
      await orca.storage.set('quickSlots', JSON.parse(sessionStorage.getItem('quickSlots')))
    }""")
    main.press("Alt+3")
    assert page.evaluate("fixture.copies") == []
    page.evaluate("fixture.release()")
    main.press("Alt+3")
    expect(main).to_have_value("Archived")
    assert page.evaluate("fixture.copies") == ["  Copy this.\r\n"]
    main.press("Alt+8")
    field = page.locator(".field-value")
    expect(field).to_be_focused()
    field.fill("main")
    field.press("Alt+3")
    assert page.evaluate("fixture.copies") == ["  Copy this.\r\n"]
    page.locator("#copy-preview").click()
    assert page.evaluate("fixture.copies.pop()") == "Check main against main."
    expect(main).to_be_focused()
    expect(page.locator("#notice")).to_be_visible()
    expect(main).to_have_value("Archived")

    # Pinning, filtering, removing a shortcut and reloading may never shift slot 8.
    main.fill("")
    prompt_row(page, 2).locator('[data-action="pin"]').click()
    page.locator("#quick").click()
    expect(rows.first).to_have_attribute("data-id", "2")
    rows.first.locator(".quick-assign").click()
    page.locator("#quick-unassign").click()
    expect(search).to_be_focused()
    expect(rows.first).to_have_attribute("data-id", "3")
    page.reload()
    expect(main).to_be_focused()
    assert shortcuts(page) == [None, None, None, None, None, None, None, 3, None]
    main.press("Alt+3")
    assert page.evaluate("fixture.copies") == []
    page.locator("#quick").click()
    assert_fits(page)
    assignment(page, 2, 8)
    page.locator("#quick-replace").click()
    expect(search).to_be_focused()
    assert shortcuts(page)[7] == 2
    page.evaluate("fixture.denyKey = 'quickSlots'")
    assignment(page, 2, 1)
    expect(page.locator("#quick-tip")).to_have_class("danger")
    assert shortcuts(page)[7] == 2 and shortcuts(page)[0] is None
    page.keyboard.press("Escape")
    expect(search).to_be_focused()
    search.fill("Review")
    search.press("ArrowDown")
    search.press("Enter")
    expect(field).to_be_focused()
    page.keyboard.press("Escape")
    assert page.evaluate("fixture.copies") == []

    # Another window can change slots or delete a selected prompt.
    page.evaluate("fixture.denyKey = null")
    page.evaluate(
        "orca.storage.set('quickSlots', [4,2,3,null,null,null,null,null,null])"
    )
    page.locator("#quick").click()
    expect(rows.first).to_have_attribute("data-id", "4")
    page.evaluate("""async () => {
      const head = await orca.storage.get('library')
      head.revision = '2-2-2-2'
      head.data.items = head.data.items.filter(item => item.id !== 4)
      await orca.storage.set('library', head)
    }""")
    expect(rows).to_have_count(3)
    search.press("Enter")
    expect(search).to_be_visible()
    search.press("Escape")
    main.press("Alt+1")
    assert page.evaluate("fixture.copies") == []
    main.press("Alt+2")
    assert page.evaluate("fixture.copies") == ["  Copy this.\r\n"]

    # The host announces a remote deletion before it answers the revision check.
    # A numbered shortcut must not copy the stale body during that first read.
    page.evaluate("""async () => {
      fixture.copies.length = 0
      const head = await orca.storage.get('library')
      head.revision = '3-3-3-3'
      head.data.items = head.data.items.filter(item => item.id !== 2)
      const get = orca.storage.get
      orca.storage.get = key => key !== 'library' ? get(key) : new Promise(resolve => {
        fixture.resumeCheck = () => { orca.storage.get = get; resolve(get(key)) }
      })
      await orca.storage.set('library', head)
    }""")
    page.wait_for_function("!!fixture.resumeCheck")
    main.press("Alt+2")
    assert page.evaluate("fixture.copies") == []
    page.evaluate("fixture.resumeCheck()")
    expect(prompt_row(page, 2)).to_have_count(0)
    main.press("Alt+2")
    assert page.evaluate("fixture.copies") == []
    main.press("Alt+3")
    expect(field).to_be_focused()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for width, locale in [(250, "en-US"), (320, "zh-CN")]:
            page = browser.new_page(viewport={"width": width, "height": 475})
            errors = []
            page.on("pageerror", lambda err, log=errors: log.append(err))
            page.set_default_timeout(3500)
            page.route("**/*", serve_panel)
            page.add_init_script(HOST.replace("'zh-CN'", repr(locale)))
            page.goto(URL)
            if locale == "zh-CN":
                page.evaluate("document.documentElement.classList.add('dark')")
                page.add_style_tag(
                    content=":root { --orca-background:#1e2027; --orca-foreground:#efefef; --orca-muted-foreground:#afb2bb }"
                )
            exercise(page)
            assert not errors, errors
            page.close()
            print("OK quick access", locale, width)
        browser.close()
