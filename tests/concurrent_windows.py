"""Exercise the browser lock across independent instances of the real panel."""

from panel_ui import HOST, ROWS, URL, library, prompt_row, seed, serve_panel, tool
from playwright.sync_api import expect, sync_playwright

# Each context is new. Only the two pages inside it see the same simulated store.
SHARED = (
    HOST.replace("sessionStorage", "localStorage")
    + """
window.addEventListener('storage', event => changed(event.key))
"""
)


def open_panel(context):
    page = context.new_page()
    page.set_default_timeout(5000)
    page.goto(URL)
    expect(page.locator("#new")).to_be_enabled()
    return page


def edit(page, item_id, body):
    if item_id:
        prompt_row(page, item_id).locator('[data-action="edit"]').click()
    else:
        page.locator("#new").click()
        page.locator("#title").fill(body)
    page.locator("#body").fill(body)


def overlap(context, case):
    a = open_panel(context)
    large = case == "copy"
    data = library(
        ("A", "original", []), ("B", "正文😀" * 7000 if large else "other", [])
    )
    seed(a, data, via_file=large)
    b = open_panel(context)
    expect(b.locator(ROWS)).to_have_count(2)
    edit(a, None if case == "new" else 1, "from A")
    if case != "copy":
        edit(b, {"same": 1, "new": None}.get(case, 2), "from B")
    if case == "timeout":
        # Control the waiting deadline without sleeping or replacing Web Locks.
        b.evaluate("""() => {
          fixture.waiter = new AbortController()
          AbortSignal.timeout = () => fixture.waiter.signal
        }""")

    # Suspend A after its final revision check, just before publishing.
    a.evaluate("""() => {
      const put = orca.storage.set
      orca.storage.set = async (key, value) => {
        if (key === 'library') await new Promise(r => fixture.resume = r)
        return put(key, value)
      }
    }""")
    a.locator("#save").click()
    a.wait_for_function("!!fixture.resume")
    if case == "copy":
        prompt_row(b, 2).locator('[data-action="copy"]').click()
        assert b.evaluate("fixture.copies") == [data["items"][1]["body"]]
    else:
        b.locator("#save").click()
    b.wait_for_function("""async () => {
      const {held, pending} = await navigator.locks.query()
      return pending.some(p => held.some(h => h.name === p.name && h.mode === 'exclusive'))
    }""")
    assert b.evaluate("fixture.saves") == 0
    if case == "timeout":
        b.evaluate("fixture.waiter.abort()")
        expect(b.locator("#notice.error")).to_contain_text("其他窗口仍在保存")
        expect(b.locator("#body")).to_have_value("from B")
    if case == "close":
        a.close()
    else:
        a.evaluate("fixture.resume()")
        expect(a.locator("#library")).to_be_visible()
    if case == "same":
        expect(b.locator("#notice.error")).to_contain_text("已在别处修改")
        expect(b.locator("#body")).to_have_value("from B")
        assert b.evaluate("fixture.saves") == 0
    elif case != "timeout":
        b.wait_for_function("fixture.saves === 1")

    # Read the published generation from scratch, not from either writer's UI.
    reader = open_panel(context)
    tool(reader, "#export")
    saved = reader.evaluate("fixture.backup.items")
    expected = {item["id"]: item["body"] for item in data["items"]}
    if case == "new":
        expected.update({3: "from A", 4: "from B"})
    elif case != "close":
        expected[1] = "from A"
    if case in ("edit", "close"):
        expected[2] = "from B"
    if case == "copy":
        assert saved[0]["id"] == 2
        assert reader.evaluate("""() => {
          const head = JSON.parse(localStorage.library)
          const parts = Object.keys(localStorage).filter(k => k.startsWith('part-'))
          return parts.length === head.count && parts.every(k => k.includes(head.revision))
        }""")
    assert {item["id"]: item["body"] for item in saved} == expected


def unavailable(context):
    page = open_panel(context)
    seed(page, library(("A", "original", [])))
    before = page.evaluate("localStorage.library")
    edit(page, 1, "draft")
    page.evaluate(
        "Object.defineProperty(navigator, 'locks', {configurable: true, value: undefined})"
    )
    page.locator("#save").click()
    expect(page.locator("#notice.error")).to_contain_text("无法安全保存")
    expect(page.locator("#body")).to_have_value("draft")
    assert page.evaluate("localStorage.library") == before
    page.evaluate("delete navigator.locks")
    page.locator("#save").click()
    expect(prompt_row(page, 1)).to_contain_text("draft")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for case in ("edit", "copy", "same", "new", "close", "timeout", "unavailable"):
            context = browser.new_context(viewport={"width": 300, "height": 540})
            errors = []
            context.on("weberror", lambda error, log=errors: log.append(error.error))
            context.route("**/*", serve_panel)
            context.add_init_script(SHARED)
            if case == "unavailable":
                unavailable(context)
            else:
                overlap(context, case)
            assert not errors, errors
            context.close()
            print("OK concurrent windows", case)
        browser.close()
