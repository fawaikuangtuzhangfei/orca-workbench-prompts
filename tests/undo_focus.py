"""Check undo recovery and keyboard intent across two live, isolated panels."""

from concurrent_windows import SHARED, edit, open_panel
from freshness import pause_next
from panel_ui import (
    ROWS,
    assert_fits,
    assert_rows,
    library,
    prompt_row,
    seed,
    serve_panel,
)
from playwright.sync_api import expect, sync_playwright


def panels(context, count=4):
    page = open_panel(context)
    data = library(*[(f"Task {i}", f"Body {i}", []) for i in range(1, count + 1)])
    for item in data["items"][:3]:
        item["pinned"] = True
    seed(page, data)
    other = open_panel(context)
    expect(other.locator(ROWS)).to_have_count(count)
    return page, other


def change(other, item_id, body):
    edit(other, item_id, body)
    other.locator("#save").click()
    expect(prompt_row(other, item_id)).to_contain_text(body)


def delete_middle(page, other):
    prompt_row(page, 2).locator('[data-action="edit"]').click()
    page.locator("#remove").click()
    expect(page.locator("#undo")).to_be_visible()
    assert_rows(other, [1, 3, 4])


def retry(page, other, *, already_committed=False):
    undo = page.locator("#undo")
    expect(undo).to_be_visible()
    expect(undo).to_be_enabled()
    expect(page.locator("#dismiss-undo")).to_be_visible()
    saves = page.evaluate("fixture.saves")
    undo.click()
    expect(undo).to_be_hidden()
    expect(page.locator("#dismiss-undo")).to_be_hidden()
    assert_rows(page, [1, 2, 3, 4])
    assert_rows(other, [1, 2, 3, 4])
    expect(prompt_row(page, 2).locator('[data-action="copy"]')).to_be_focused()
    assert page.evaluate("fixture.saves") == saves + (0 if already_committed else 1)
    assert page.evaluate("fixture.copies") == []
    page.reload()
    assert_rows(page, [1, 2, 3, 4])
    expect(prompt_row(page, 2)).to_contain_text("Body 2")
    expect(prompt_row(page, 4)).to_contain_text("Remote edit")


def undo_timeout(context):
    page, other = panels(context)
    page.clock.install()
    page.reload()
    delete_middle(page, other)
    edit(other, 4, "Remote edit")
    pause_next(other, "set")
    other.locator("#save").click()
    other.wait_for_function("!!fixture.resume")

    # Keep the real browser lock, control only the queued request's deadline.
    page.evaluate("""() => {
      const original = AbortSignal.timeout
      const waiter = new AbortController()
      AbortSignal.timeout = () => waiter.signal
      fixture.expire = () => { AbortSignal.timeout = original; waiter.abort() }
    }""")
    undo = page.locator("#undo")
    undo.click()
    page.wait_for_function("""async () => (await navigator.locks.query())
      .pending.some(lock => lock.name === 'promptkit-library')""")
    page.clock.fast_forward(9000)
    expect(undo).to_be_visible()
    expect(undo).to_be_disabled()
    page.keyboard.press("Enter")
    page.evaluate("fixture.expire()")
    expect(page.locator("#notice.error")).to_contain_text("其他窗口仍在保存")
    # Waiting for the other writer can outlive the error message too.
    page.clock.fast_forward(9000)
    expect(undo).to_be_visible()
    expect(undo).to_be_enabled()
    other.evaluate("fixture.resume()")
    expect(prompt_row(page, 4)).to_contain_text("Remote edit")
    assert_rows(page, [1, 3, 4])
    retry(page, other)


def undo_background_error(context):
    page, other = panels(context)
    delete_middle(page, other)
    page.evaluate("""() => {
      const get = orca.storage.get
      orca.storage.get = async key => {
        if (key === 'library') throw Error('Temporarily offline')
        return get(key)
      }
      fixture.reconnect = () => { orca.storage.get = get }
    }""")
    change(other, 4, "During outage")
    expect(page.locator("#notice.error")).to_contain_text("无法读取提示词库")
    expect(page.locator("#undo")).to_be_visible()
    page.evaluate("fixture.reconnect()")
    change(other, 4, "Remote edit")
    expect(prompt_row(page, 4)).to_contain_text("Remote edit")
    # Even a subsequent failed write must not consume the retry action.
    page.evaluate("fixture.denyKey = 'library'")
    page.locator("#undo").click()
    expect(page.locator("#notice.error")).to_contain_text("保存提示词库失败")
    assert_rows(other, [1, 3, 4])
    page.evaluate("fixture.denyKey = null")
    retry(page, other)


def unconfirmed_undo(context):
    page, other = panels(context)
    delete_middle(page, other)
    change(other, 4, "Remote edit")
    expect(prompt_row(page, 4)).to_contain_text("Remote edit")
    # The restore committed, but its acknowledgement and first read were lost.
    page.evaluate("""() => {
      const {get, set} = orca.storage
      orca.storage.set = async (key, value) => {
        await set(key, value)
        if (key !== 'library') return
        orca.storage.set = set
        orca.storage.get = async key => {
          if (key !== 'library') return get(key)
          orca.storage.get = get
          throw Error('Unavailable')
        }
        throw Error('Lost acknowledgement')
      }
    }""")
    page.locator("#undo").click()
    expect(page.locator("#notice.error")).to_contain_text("无法确认保存结果")
    expect(prompt_row(other, 2)).to_contain_text("Body 2")
    return page, other


def undo_lost_ack(context):
    page, other = unconfirmed_undo(context)
    retry(page, other, already_committed=True)


def undo_deleted_again(context):
    page, other = unconfirmed_undo(context)
    delete_middle(other, page)
    before = page.evaluate("localStorage.library")
    page.locator("#undo").click()
    expect(page.locator("#notice.error")).to_contain_text("核对撤销结果")
    assert page.evaluate("localStorage.library") == before
    assert_rows(page, [1, 3, 4])
    assert_rows(other, [1, 3, 4])


def dismiss_retry(context):
    page, other = panels(context)
    page.set_viewport_size({"width": 250, "height": 475})
    delete_middle(page, other)
    page.evaluate("fixture.denyKey = 'library'")
    page.locator("#undo").click()
    expect(page.locator("#notice.error")).to_be_visible()
    assert_fits(page)
    page.locator("#dismiss-undo").click()
    expect(page.locator("#undo")).to_be_hidden()
    page.evaluate("fixture.denyKey = null")
    change(other, 4, "Remote edit")
    expect(prompt_row(page, 4)).to_contain_text("Remote edit")
    expect(page.locator("#undo")).to_be_hidden()
    assert_rows(page, [1, 3, 4])


def pending_undo(context):
    page, other = panels(context)
    delete_middle(page, other)
    pause_next(page, "set")
    page.locator("#undo").click()
    page.wait_for_function("!!fixture.resume")
    return page, other


def undo_after_search(context):
    page, other = pending_undo(context)
    search = page.locator("#search")
    search.fill("Task")
    search.press("ArrowDown")
    selected = page.locator("#list .selected")
    expect(selected).to_have_attribute("data-id", "3")
    page.evaluate("fixture.resume()")
    assert_rows(page, [1, 2, 3, 4])
    assert_rows(other, [1, 2, 3, 4])
    expect(search).to_be_focused()
    expect(search).to_have_value("Task")
    expect(selected).to_have_attribute("data-id", "3")
    page.keyboard.press("Enter")
    assert page.evaluate("fixture.copies") == ["Body 3"]


def undo_after_edit(context):
    page, other = pending_undo(context)
    edit(page, 3, "Unsaved draft")
    page.evaluate("fixture.resume()")
    assert_rows(other, [1, 2, 3, 4])
    expect(page.locator("#body")).to_be_focused()
    expect(page.locator("#body")).to_have_value("Unsaved draft")
    page.locator("#save").click()
    expect(prompt_row(other, 3)).to_contain_text("Unsaved draft")
    expect(prompt_row(page, 2)).to_contain_text("Body 2")


def offscreen_copy(context):
    page, other = panels(context, 34)
    copy = prompt_row(page, 30).locator('[data-action="copy"]')
    copy.click()
    expect(copy).to_be_focused()
    expect(copy).to_be_in_viewport()
    # Wait for recency to move the row before the other panel edits its text.
    expect(other.locator(ROWS).nth(3)).to_have_attribute("data-id", "30")
    change(other, 30, "Unseen replacement")
    expect(prompt_row(page, 30)).to_contain_text("Unseen replacement")
    expect(copy).not_to_be_in_viewport()
    expect(copy).not_to_be_focused()
    page.keyboard.press("Enter")
    assert page.evaluate("fixture.copies") == ["Body 30"]


def offscreen_pin(context):
    page, other = panels(context, 34)
    row = prompt_row(page, 30)
    copy = row.locator('[data-action="copy"]')
    copy.scroll_into_view_if_needed()
    copy.focus()
    expect(copy).to_be_in_viewport()
    prompt_row(other, 30).locator('[data-action="pin"]').click()
    expect(row.locator('[data-action="pin"]')).to_have_attribute("aria-pressed", "true")
    expect(copy).not_to_be_in_viewport()
    expect(copy).not_to_be_focused()
    page.keyboard.press("Enter")
    assert page.evaluate("fixture.copies") == []


def visible_button(context):
    page, other = panels(context)
    copy = prompt_row(page, 2).locator('[data-action="copy"]')
    copy.focus()
    change(other, 4, "Unrelated")
    expect(prompt_row(page, 4)).to_contain_text("Unrelated")
    expect(copy).to_be_focused()
    page.keyboard.press("Enter")
    assert page.evaluate("fixture.copies") == ["Body 2"]
    page.keyboard.down("Space")
    change(other, 2, "Replacement")
    expect(prompt_row(page, 2)).to_contain_text("Replacement")
    expect(copy).to_be_in_viewport()
    page.keyboard.up("Space")
    page.keyboard.press("Enter")
    assert page.evaluate("fixture.copies") == ["Body 2"]
    copy.focus()
    page.keyboard.press("Enter")
    assert page.evaluate("fixture.copies") == ["Body 2", "Replacement"]


def changed_selection(context, quick=False):
    page, other = panels(context)
    if quick:
        page.locator("#quick").click()
    search = page.locator("#quick-search" if quick else "#search")
    results = page.locator(".quick-row" if quick else ROWS)
    search.fill("Task 2")
    expect(results).to_have_count(1)
    change(other, 2, "Replacement")
    expect(results).to_contain_text("Replacement")
    expect(search).to_be_focused()
    page.keyboard.press("Enter")
    assert page.evaluate("fixture.copies") == []
    expect(search).to_be_focused()
    page.keyboard.press("ArrowDown")
    page.keyboard.press("Enter")
    assert page.evaluate("fixture.copies") == ["Replacement"]


def changed_quick_selection(context):
    changed_selection(context, quick=True)


def quick_assign_focus(context):
    page, other = panels(context)
    page.locator("#quick").click()
    page.locator("#quick-search").press("Tab")
    expect(page.locator(".is-current .quick-assign")).to_be_focused()
    change(other, 4, "Unrelated")
    expect(page.locator('.quick-row[data-id="4"]')).to_contain_text("Unrelated")
    # Enter meant "assign shortcut". It must not silently become "copy".
    expect(page.locator(".is-current .quick-assign")).to_be_focused()
    page.keyboard.press("Enter")
    assert page.evaluate("fixture.copies") == []
    expect(page.locator("#quick-slots")).to_be_visible()
    page.keyboard.press("Escape")
    close = page.locator("#quick-close")
    close.focus()
    change(other, 4, "Another edit")
    expect(page.locator('.quick-row[data-id="4"]')).to_contain_text("Another edit")
    expect(close).to_be_focused()
    page.keyboard.press("Enter")
    expect(page.locator("#quick-dialog")).to_be_hidden()
    assert page.evaluate("fixture.copies") == []


def offscreen_search(context):
    page, other = panels(context, 34)
    search = page.locator("#search")
    search.fill("Task")
    for _ in range(29):
        search.press("ArrowDown")
    row = prompt_row(page, 30)
    expect(page.locator("#list .selected")).to_have_attribute("data-id", "30")
    expect(row).to_be_in_viewport()
    prompt_row(other, 30).locator('[data-action="pin"]').click()
    expect(row.locator('[data-action="pin"]')).to_have_attribute("aria-pressed", "true")
    expect(row).not_to_be_in_viewport()
    expect(search).to_be_focused()
    page.keyboard.press("Enter")
    assert page.evaluate("fixture.copies") == []


def manual_scroll(context):
    page, _ = panels(context, 34)
    for quick in (False, True):
        if quick:
            page.locator("#quick").click()
        search = page.locator("#quick-search" if quick else "#search")
        results = page.locator("#quick-results" if quick else "#list")
        current = results.locator(".is-current" if quick else ".selected")
        search.fill("Task")
        expect(current).to_have_attribute("data-id", "1")
        results.evaluate("list => { list.scrollTop = list.scrollHeight }")
        expect(current).not_to_be_in_viewport()
        page.keyboard.press("Enter")
        assert page.evaluate("fixture.copies") == []
        expect(search).to_be_focused()
        page.keyboard.press("ArrowDown")
        expect(current).to_be_in_viewport()
        page.keyboard.press("Enter")
        assert page.evaluate("fixture.copies.splice(0)") == ["Body 1"]


def setup_template(context):
    page, other = panels(context)
    change(other, 4, "Template {{field}}")
    expect(prompt_row(page, 4)).to_contain_text("Template")
    return page, other


def open_template(page, quick):
    if quick:
        page.keyboard.press("Alt+q")
    search = page.locator("#quick-search" if quick else "#search")
    search.fill("Task 4")
    page.keyboard.press("Enter")
    expect(page.locator(".field-value")).to_be_focused()


def return_after_change(context, quick=False):
    page, other = setup_template(context)
    search = page.locator("#search")
    if quick:
        search.fill("Task 2")
    open_template(page, quick)
    # Wait for the passive library read following the head notification.
    pause_next(page, "get", skip=1)
    change(other, 2 if quick else 4, "New plain text")
    page.wait_for_function("!!fixture.resume")
    page.evaluate("fixture.resume()")
    page.keyboard.press("Escape")
    expect(search).to_be_focused()
    expect(page.locator(ROWS)).to_contain_text("New plain text")
    page.keyboard.press("Enter")
    assert page.evaluate("fixture.copies") == []
    search.press("ArrowDown")
    search.press("Enter")
    assert page.evaluate("fixture.copies") == ["New plain text"]


def quick_return_changed(context):
    return_after_change(context, quick=True)


def quick_return_button(context):
    page, _ = setup_template(context)
    search = page.locator("#search")
    search.fill("Task")
    button = prompt_row(page, 2).locator('[data-action="copy"]')
    button.focus()
    expect(page.locator(".row.selected")).to_have_attribute("data-id", "1")
    open_template(page, quick=True)
    page.keyboard.press("Escape")
    expect(button).to_be_focused()
    page.keyboard.press("Enter")
    assert page.evaluate("fixture.copies") == ["Body 2"]


def quick_slot_changed(context, saving=False):
    page, other = panels(context)
    page.locator("#quick").click()
    search = page.locator("#quick-search")
    search.fill("Task 2")
    page.locator(".quick-assign").click()
    if saving:
        page.evaluate("""() => {
          const set = orca.storage.set
          orca.storage.set = async (key, value) => {
            if (key === 'quickSlots') {
              orca.storage.set = set
              await new Promise(resolve => { fixture.resume = resolve })
            }
            return set(key, value)
          }
        }""")
        page.locator('[data-slot="3"]').click()
        page.wait_for_function("!!fixture.resume")
    change(other, 2, "Replacement")
    expect(prompt_row(page, 2)).to_contain_text("Replacement")
    if saving:
        page.evaluate("fixture.resume()")
        page.wait_for_function("JSON.parse(localStorage.quickSlots || '[]')[2] === 2")
    else:
        page.keyboard.press("Escape")
    expect(search).to_be_focused()
    page.keyboard.press("Enter")
    assert page.evaluate("fixture.copies") == []
    search.press("ArrowDown")
    search.press("Enter")
    assert page.evaluate("fixture.copies") == ["Replacement"]


def quick_slot_saving(context):
    quick_slot_changed(context, saving=True)


def undo_in_quick_slots(context):
    page, other = pending_undo(context)
    page.locator("#quick").click()
    page.locator("#quick-search").fill("Task 3")
    page.locator(".quick-assign").click()
    choice = page.locator('[data-slot="3"]')
    choice.focus()
    page.evaluate("fixture.resume()")
    expect(prompt_row(page, 2)).to_contain_text("Body 2")
    expect(prompt_row(other, 2)).to_contain_text("Body 2")
    expect(choice).to_be_focused()
    page.keyboard.press("Enter")
    page.wait_for_function("JSON.parse(localStorage.quickSlots || '[]')[2] === 3")
    assert page.evaluate("fixture.copies") == []


def unavailable_slot_owner(context):
    page, other = panels(context)
    # The shortcut event can overtake the library event for its new owner.
    pause_next(page, "get")
    edit(other, None, "Remote")
    other.locator("#save").click()
    expect(prompt_row(other, 5)).to_be_visible()
    page.wait_for_function("!!fixture.resume")
    other.locator("#quick").click()
    other.locator('.quick-row[data-id="5"] .quick-assign').click()
    other.locator('[data-slot="1"]').click()
    expect(other.locator("#quick-tip")).to_contain_text("已设置")
    page.locator("#quick").click()
    page.locator('.quick-row[data-id="2"] .quick-assign').click()
    slot = page.locator('[data-slot="1"]')
    replace = page.locator("#quick-replace")
    expect(slot).to_contain_text("已占用")
    slot.click()
    expect(replace).to_be_visible()
    assert page.evaluate("JSON.parse(localStorage.quickSlots)[0]") == 5
    page.evaluate("fixture.resume()")
    expect(slot).to_contain_text("Remote")
    expect(replace).to_be_hidden()
    assert page.evaluate("JSON.parse(localStorage.quickSlots)[0]") == 5

    # A legitimately deleted prompt also requires confirmation, then its
    # reserved shortcut may be reused without being reclaimed by undo.
    other.locator("#quick-close").click()
    prompt_row(other, 5).locator('[data-action="edit"]').click()
    other.locator("#remove").click()
    expect(slot).to_contain_text("已占用")
    slot.click()
    replace.click()
    expect(page.locator("#quick-tip")).to_contain_text("已设置")
    other.locator("#undo").click()
    expect(prompt_row(page, 5)).to_contain_text("Remote")
    assert page.evaluate("JSON.parse(localStorage.quickSlots)[0]") == 2


def late_slot_conflict(context):
    page, _ = panels(context)
    page.locator("#quick").click()
    page.locator('.quick-row[data-id="2"] .quick-assign').click()
    # Another panel won the number but its change event has not arrived.
    page.evaluate("""() => {
      localStorage.quickSlots = JSON.stringify([1, ...Array(8).fill(null)])
      const get = orca.storage.get
      let reads = 0
      orca.storage.get = async key => {
        if (key === 'quickSlots' && ++reads > 1)
          await new Promise(resolve => { fixture['release' + reads] = resolve })
        return get(key)
      }
    }""")
    choice = page.locator('[data-slot="1"]')
    choice.click()
    page.wait_for_function("!!fixture.release2")
    # Deliver the delayed event during the loser's verification read.
    page.evaluate("orca.storage.set('quickSlots', JSON.parse(localStorage.quickSlots))")
    page.wait_for_function("!!fixture.release3")
    page.evaluate("fixture.release2()")
    page.evaluate("fixture.release3()")
    expect(choice).to_contain_text("Task 1")
    expect(page.locator("#quick-tip.danger")).to_contain_text("快捷键已在别处更改")
    assert page.evaluate("JSON.parse(localStorage.quickSlots)[0]") == 1


def quick_excerpt_changed(context):
    page, other = panels(context)
    start = "Shared text " * 40
    edit(other, 2, start + "old ending")
    other.locator("#save").click()
    expect(prompt_row(page, 2)).to_contain_text("Shared text")
    page.locator("#quick").click()
    page.locator("#quick-search").fill("Task 2")
    excerpt = page.locator(".quick-use").inner_text()
    page.locator(".quick-assign").click()
    edit(other, 2, start + "new ending")
    other.locator("#save").click()
    expect(page.locator("#quick-back")).to_be_focused()
    page.keyboard.press("Escape")
    assert page.locator(".quick-use").inner_text() == excerpt
    page.keyboard.press("Enter")
    assert page.evaluate("fixture.copies") == []


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for test in (
            undo_timeout,
            undo_background_error,
            undo_lost_ack,
            undo_deleted_again,
            dismiss_retry,
            undo_after_search,
            undo_after_edit,
            offscreen_copy,
            offscreen_pin,
            visible_button,
            changed_selection,
            changed_quick_selection,
            quick_assign_focus,
            offscreen_search,
            manual_scroll,
            return_after_change,
            quick_return_changed,
            quick_return_button,
            quick_slot_changed,
            quick_slot_saving,
            undo_in_quick_slots,
            unavailable_slot_owner,
            late_slot_conflict,
            quick_excerpt_changed,
        ):
            context = browser.new_context(viewport={"width": 320, "height": 540})
            errors = []
            context.on("weberror", lambda error, log=errors: log.append(error.error))
            context.route("**/*", serve_panel)
            context.add_init_script(SHARED)
            test(context)
            assert not errors, errors
            context.close()
            print("OK", test.__name__)
        browser.close()
