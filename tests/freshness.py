"""Hold individual host calls to exercise stale reads, backups and rapid pins."""

from panel_ui import HOST, URL, library, prompt_row, seed, serve_panel, tool
from playwright.sync_api import expect, sync_playwright


def samples(version):
    return library(
        ("Review", f"{version} text", ["Work"]),
        ("Template", version + " {{module}}", ["Work"]),
        ("Notes", "Personal note", []),
    )


def pause_next(page, method, skip=0):
    # Delay only one library request. Preferences and remote events still flow.
    page.evaluate(
        """([method, skip]) => {
          const bridge = method === 'saveAs' ? orca.files : orca.storage
          const original = bridge[method]
          fixture.resume = null
          bridge[method] = async (...args) => {
            if (bridge === orca.storage && args[0] !== 'library') return original(...args)
            if (skip-- > 0) return original(...args)
            bridge[method] = original
            await new Promise(resolve => { fixture.resume = resolve })
            return original(...args)
          }
        }""",
        [method, skip],
    )


def publish(page, data):
    page.evaluate(
        """data => orca.storage.set('library', {
          revision: '1-2-3-' + fixture.saves, data
        })""",
        data,
    )


def pause_refresh(page):
    pause_next(page, "get")
    publish(page, samples("New"))
    page.wait_for_function("!!fixture.resume")


def blocked_export(page):
    tool(page, "#export")
    assert page.evaluate("fixture.backup") is None
    expect(page.locator("#notice.error")).to_be_visible()


def list_copy(page):
    row = prompt_row(page, 1)
    page.evaluate("orca.storage.set('quickSlots', [1, ...Array(8).fill(null)])")
    expect(row.locator(".row-shortcut")).to_be_visible()
    search = page.locator("#search")
    search.fill("Review")
    pause_refresh(page)
    search.press("Enter")
    search.press("Alt+1")
    row.locator('[data-action="copy"]').click()
    page.locator("#quick").click()
    page.locator('.quick-row[data-id="1"] .quick-use').click()
    expect(page.locator("#quick-dialog")).to_be_hidden()
    assert page.evaluate("fixture.copies") == []
    expect(page.locator("#fallback")).to_be_hidden()
    page.evaluate("fixture.resume()")
    expect(row).to_contain_text("New text")
    row.locator('[data-action="copy"]').click()
    assert page.evaluate("fixture.copies") == ["New text"]


def recency_refresh(page):
    # The recency update itself may be the first reader of a remote edit.
    pause_next(page, "get")
    prompt_row(page, 3).locator('[data-action="copy"]').click()
    page.wait_for_function("!!fixture.resume")
    publish(page, samples("New"))
    page.evaluate("fixture.resume()")
    expect(prompt_row(page, 1)).to_contain_text("New text")
    prompt_row(page, 1).locator('[data-action="copy"]').click()
    assert page.evaluate("fixture.copies") == ["Personal note", "New text"]


def delay_notification(page, data=None):
    # The host may return a newer head before dispatching its change event.
    # Publish through the real writer with a silent bridge, including chunks.
    page.evaluate(
        """async data => {
          const {createStore} = await import('./storage.js')
          const other = createStore({
            get: key => orca.storage.get(key),
            keys: () => orca.storage.keys(),
            async set(key, value) { sessionStorage.setItem(key, JSON.stringify(value)) },
            async delete(key) { sessionStorage.removeItem(key) }
          })
          await other.update(() => data)
        }""",
        data or samples("New"),
    )


def export_before_notification(page):
    delay_notification(page)
    blocked_export(page)
    expect(prompt_row(page, 1)).to_contain_text("New text")
    assert page.evaluate("fixture.backup") is None
    tool(page, "#export")
    assert page.evaluate("fixture.backup") == samples("New")


def interrupted_chunk_before_notification(page):
    data = samples("New")
    data["items"][2]["body"] = "x" * 61000
    delay_notification(page, data)
    page.evaluate("""() => {
      const get = orca.storage.get
      orca.storage.get = async key => {
        if (!key.startsWith('part-')) return get(key)
        orca.storage.get = get
        const part = sessionStorage.getItem(key)
        fixture.restore = () => {
          sessionStorage.setItem(key, part)
          return orca.storage.set('library', JSON.parse(sessionStorage.library))
        }
        await new Promise(resolve => { fixture.resume = resolve })
        sessionStorage.removeItem(key)
        return null
      }
    }""")
    pin = prompt_row(page, 2).locator('[data-action="pin"]')
    pin.click()
    page.wait_for_function("!!fixture.resume")
    # The head is known to be newer even while its first chunk is outstanding.
    row = prompt_row(page, 1)
    copy = row.locator('[data-action="copy"]')
    copy.click()
    assert page.evaluate("fixture.copies") == []
    blocked_export(page)
    page.evaluate("fixture.resume()")
    expect(page.locator("#notice.error")).to_contain_text("无法读取提示词库")
    copy.click()
    assert page.evaluate("fixture.copies") == []
    blocked_export(page)
    page.evaluate("fixture.restore()")
    expect(row).to_contain_text("New text")
    expect(pin).to_have_attribute("aria-pressed", "false")
    assert page.evaluate("fixture.backup") is None
    tool(page, "#export")
    assert page.evaluate("fixture.backup") == data
    copy.click()
    assert page.evaluate("fixture.copies") == ["New text"]


def failed_pin_before_notification(page):
    pause_next(page, "set")
    delay_notification(page)
    pin = prompt_row(page, 2).locator('[data-action="pin"]')
    pin.click()
    page.wait_for_function("!!fixture.resume")
    # The pending write has already observed a new version of this other item.
    row = prompt_row(page, 1)
    row.locator('[data-action="copy"]').click()
    assert page.evaluate("fixture.copies") == []
    blocked_export(page)
    page.evaluate(
        "() => { fixture.denyKey = 'library'; fixture.unblock = fixture.resume }"
    )
    # Allow the acknowledgement check and pause the subsequent refresh.
    pause_next(page, "get", skip=1)
    page.evaluate("fixture.unblock()")
    expect(page.locator("#notice.error")).to_contain_text("保存提示词库失败")
    page.wait_for_function("!!fixture.resume")
    blocked_export(page)
    page.evaluate("fixture.denyKey = null; fixture.resume()")
    expect(row).to_contain_text("New text")
    expect(pin).to_have_attribute("aria-pressed", "false")
    tool(page, "#export")
    assert page.evaluate("fixture.backup") == samples("New")
    row.locator('[data-action="copy"]').click()
    assert page.evaluate("fixture.copies") == ["New text"]


def conflict_before_notification(page):
    row = prompt_row(page, 1)
    row.locator('[data-action="edit"]').click()
    page.locator("#body").fill("My draft")
    delay_notification(page)
    page.locator("#save").click()
    expect(page.locator("#notice.error")).to_contain_text("已在别处修改")
    expect(page.locator("#body")).to_have_value("My draft")
    page.locator("#cancel").click()
    page.locator("#drop").click()
    expect(row).to_contain_text("New text")
    tool(page, "#export")
    assert page.evaluate("fixture.backup") == samples("New")
    assert page.evaluate("JSON.parse(sessionStorage.library).data") == samples("New")


def preview_copy(page):
    prompt_row(page, 1).locator(".row-title").click()
    expect(page.locator("#preview")).to_have_text("Old text")
    pause_refresh(page)
    page.locator("#copy-preview").click()
    assert page.evaluate("fixture.copies") == []
    page.evaluate("fixture.resume()")
    page.keyboard.press("Escape")
    expect(prompt_row(page, 1)).to_contain_text("New text")


def fill_copy(page):
    search = page.locator("#search")
    search.fill("Template")
    search.press("Enter")
    field = page.locator(".field-value")
    field.fill("checkout")
    pause_refresh(page)
    field.press("Control+Enter")
    expect(field).to_have_value("checkout")
    assert page.evaluate("fixture.copies") == []
    page.evaluate("fixture.resume()")
    page.locator("#copy-preview").click()
    expect(page.locator("#notice.error")).to_contain_text("修改")
    expect(field).to_have_value("checkout")
    assert page.evaluate("fixture.copies") == []
    page.keyboard.press("Escape")
    expect(prompt_row(page, 2)).to_contain_text("New")
    search.press("Enter")
    field.fill("checkout")
    field.press("Control+Enter")
    assert page.evaluate("fixture.copies") == ["New checkout"]


def pending_export(page):
    pause_refresh(page)
    blocked_export(page)
    page.evaluate("fixture.resume()")
    expect(prompt_row(page, 1)).to_contain_text("New text")

    pause_next(page, "set")
    pin = prompt_row(page, 2).locator('[data-action="pin"]')
    pin.click()
    page.wait_for_function("!!fixture.resume")
    blocked_export(page)
    page.evaluate("fixture.resume()")
    expect(pin).to_have_attribute("aria-pressed", "true")


def failed_refresh(page):
    page.evaluate("""() => {
      const get = orca.storage.get
      orca.storage.get = async key => {
        if (key === 'library') throw Error('Offline')
        return get(key)
      }
      fixture.reconnect = () => { orca.storage.get = get }
    }""")
    publish(page, samples("New"))
    expect(page.locator("#notice.error")).to_be_visible()
    copy = prompt_row(page, 1).locator('[data-action="copy"]')
    copy.click()
    blocked_export(page)
    assert page.evaluate("fixture.copies") == []
    page.evaluate("fixture.reconnect()")
    publish(page, samples("Latest"))
    expect(prompt_row(page, 1)).to_contain_text("Latest text")
    copy.click()
    assert page.evaluate("fixture.copies") == ["Latest text"]


def export_snapshot(page):
    # The full backup and notice must describe the same point in time.
    page.locator("#search").fill("Review")
    pause_next(page, "saveAs")
    tool(page, "#export")
    page.wait_for_function("!!fixture.resume")
    smaller = samples("New")
    smaller["items"].pop()
    publish(page, smaller)
    expect(page.locator("#count")).to_have_text("2")
    page.evaluate("fixture.resume()")
    expect(page.locator("#notice")).to_contain_text("已导出 3")
    assert page.evaluate("fixture.backup") == samples("Old")


def export_outcomes(page):
    page.evaluate("""() => {
      orca.files.saveAs = async () => {
        if (fixture.cancelled) throw Error('Destination unavailable')
        fixture.cancelled = true
        return { status: 'cancelled' }
      }
    }""")
    tool(page, "#export")
    page.wait_for_function("fixture.cancelled")
    expect(page.locator("#notice")).not_to_contain_text("已导出")
    tool(page, "#export")
    expect(page.locator("#notice.error")).to_contain_text("导出失败")


def remote_pin(page):
    # Another writer has already fulfilled this pin request before our read.
    pin = prompt_row(page, 2).locator('[data-action="pin"]')
    pause_next(page, "get")
    pin.click()
    page.wait_for_function("!!fixture.resume")
    remote = samples("New")
    remote["items"][1]["pinned"] = True
    publish(page, remote)
    page.evaluate("fixture.resume()")
    expect(pin).to_have_attribute("aria-pressed", "true")
    expect(prompt_row(page, 1)).to_contain_text("New text")
    page.reload()
    expect(pin).to_have_attribute("aria-pressed", "true")


def rapid_pins(page):
    def pin(i):
        return prompt_row(page, i).locator('[data-action="pin"]')

    pause_next(page, "set")
    pin(2).click()
    page.wait_for_function("!!fixture.resume")
    if pin(2).is_enabled():
        pin(2).click()
    pin(3).click()
    page.evaluate("fixture.resume()")
    expect(pin(3)).to_have_attribute("aria-pressed", "true")
    page.reload()
    for i in [1, 2, 3]:
        expect(pin(i)).to_have_attribute("aria-pressed", "true")
    page.evaluate("fixture.denyKey = 'library'")
    pin(3).click()
    expect(page.locator("#notice.error")).to_be_visible()
    expect(pin(3)).to_have_attribute("aria-pressed", "true")
    page.evaluate("fixture.denyKey = null")
    pin(3).click()
    expect(pin(3)).to_have_attribute("aria-pressed", "false")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for test in (
            list_copy,
            recency_refresh,
            export_before_notification,
            interrupted_chunk_before_notification,
            failed_pin_before_notification,
            conflict_before_notification,
            preview_copy,
            fill_copy,
            pending_export,
            failed_refresh,
            export_snapshot,
            export_outcomes,
            remote_pin,
            rapid_pins,
        ):
            page = browser.new_page(viewport={"width": 310, "height": 560})
            page.set_default_timeout(4000)
            errors = []
            page.on("pageerror", lambda err, log=errors: log.append(err))
            page.route("**/*", serve_panel)
            page.add_init_script(HOST)
            page.goto(URL)
            seed(page, samples("Old"))
            test(page)
            assert not errors, errors
            page.close()
            print("OK", test.__name__)
        browser.close()
