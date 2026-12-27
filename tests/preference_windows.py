"""Serialize preference edits across actual panels with delayed host writes."""

from concurrent_windows import SHARED, open_panel
from freshness import pause_next
from panel_ui import ROWS, assert_rows, library, prompt_row, seed, serve_panel
from playwright.sync_api import expect, sync_playwright

SLOTS = "quickSlots"
TAGS = "tagOrder"
PINS = "pinnedOrder"
RECOVERY = (
    "before_delete",
    "before_undo",
    "during_undo",
    "restore_failure",
    "rejected",
    "lost_ack",
    "unrelated",
)


def panels(context, key, filtered=False):
    a = open_panel(context)
    data = library(*[(f"Item {i}", f"Body {i}", [f"T{i}"]) for i in range(1, 5)])
    for item in data["items"]:
        item["pinned"] = True
        if filtered:
            item["tags"].append("Odd" if item["id"] % 2 else "Even")
    seed(a, data)
    a.wait_for_function("!!localStorage.pinnedOrder && !!localStorage.tagOrder")
    b = open_panel(context)
    expect(b.locator(ROWS)).to_have_count(4)

    # A has read the preference, but hasn't published its change yet.
    a.evaluate(
        """key => {
      const put = orca.storage.set
      orca.storage.set = async (name, value) => {
        if (name === key) await new Promise(resolve => fixture.resume = resolve)
        return put(name, value)
      }
    }""",
        key,
    )
    return a, b


def release(a, b, key):
    # Wait until B would overwrite A without serialization. Keep Web Locks
    # and the host's real notification ordering intact in both pages.
    b.wait_for_function(
        """async key => {
      const {held, pending} = await navigator.locks.query()
      const target = lock => lock.name === 'promptkit-' + key
      return held.some(target) && pending.some(target)
    }""",
        arg=key,
    )
    a.evaluate("fixture.resume()")


def assign(page, prompt_id, number):
    page.locator("#quick").click()
    page.locator(f'.quick-row[data-id="{prompt_id}"] .quick-assign').click()
    page.locator(f'#quick-slots [data-slot="{number}"]').click()


def slots(context, mode):
    a, b = panels(context, SLOTS)
    assign(a, 1, 1)
    a.wait_for_function("!!fixture.resume")
    assign(b, 1 if mode == "same_prompt" else 2, 1 if mode == "same_number" else 2)
    release(a, b, SLOTS)
    tip = b.locator("#quick-tip")
    if mode != "independent":
        expect(tip).to_contain_text("快捷键已在别处更改")
        expect(b.locator('#quick-slots [data-slot="1"]')).to_contain_text("Item 1")
        assert b.evaluate("JSON.parse(localStorage.quickSlots)") == [1] + [None] * 8
        # Explicit retry can now use the displayed state.
        b.locator("#quick-back").click()
        b.locator('.quick-row[data-id="2"] .quick-assign').click()
        b.locator('#quick-slots [data-slot="2"]').click()
    expect(tip).to_contain_text("已设置")
    reader = open_panel(context)
    assert reader.evaluate("JSON.parse(localStorage.quickSlots)") == [1, 2] + [None] * 7
    for page in (a, b, reader):
        for item in (1, 2):
            expect(prompt_row(page, item).locator(".row-shortcut")).to_contain_text(
                str(item)
            )
    reader.locator("#search").press("Alt+1")
    assert reader.evaluate("fixture.copies") == ["Body 1"]


def move(page, key, item):
    if key == TAGS:
        if not page.locator("#tag-picker").is_visible():
            page.locator("#manage-tags").click()
        row = page.locator("#tag-options .tag-option").filter(
            has=page.locator(".tag-select", has_text=f"T{item}")
        )
    else:
        row = prompt_row(page, item)
    row.locator(".grip").press("ArrowUp")


def stored(page, key):
    return page.evaluate("key => JSON.parse(localStorage[key])", key)


def independent_keys(context):
    a, b = panels(context, PINS)
    move(a, PINS, 2)
    a.wait_for_function("!!fixture.resume")
    # A suspended reorder must not prevent normal assignment, copying or
    # recording recency. The subsequent order commit keeps the same IDs.
    assign(b, 4, 1)
    expect(b.locator("#quick-tip")).to_contain_text("已设置")
    b.locator("#quick-search").press("Alt+1")
    assert b.evaluate("fixture.copies") == ["Body 4"]
    b.wait_for_function("JSON.parse(localStorage.library).data.items[0].id === 4")
    a.evaluate("fixture.resume()")
    assert_rows(b, [2, 1, 3, 4])
    assert stored(b, SLOTS) == [4] + [None] * 8


def order(context, key, mode):
    filtered = mode == "filtered"
    a, b = panels(context, key, filtered)
    before = a.evaluate("localStorage.library")
    if filtered:
        for page, name in [(a, "Odd"), (b, "Even")]:
            page.locator("#tags-list").get_by_role(
                "button", name=name, exact=True
            ).click()
    move(a, key, 3 if filtered else 2)
    a.wait_for_function("!!fixture.resume")
    move(b, key, 3 if mode == "conflict" else 4)
    release(a, b, key)
    if mode == "conflict":
        error = b.locator("#tag-tip" if key == TAGS else "#notice.error")
        expect(error).to_contain_text("排序已在其他窗口更改")
        if key == TAGS:
            expect(b.locator(".tag-select")).to_have_text(["T2", "T1", "T3", "T4"])
        else:
            assert_rows(b, [2, 1, 3, 4])
        move(b, key, 4)
    expected = [3, 4, 1, 2] if filtered else [2, 1, 4, 3]
    if key == TAGS:
        expected = [f"T{i}" for i in expected]
    b.wait_for_function(
        "([key, order]) => localStorage[key] === JSON.stringify(order)",
        arg=[key, expected],
    )
    reader = open_panel(context)
    assert stored(reader, key) == expected
    assert reader.evaluate("localStorage.library") == before
    if key == TAGS:
        for page in (a, b):
            expect(page.locator(".tag-select")).to_have_text(expected)
        expect(reader.locator("#tags-list button")).to_have_text(["全部", *expected])
    else:
        assert_rows(reader, expected)


def pin_recovery(context, mode):
    page, other = panels(context, None)
    if mode == "unrelated":
        prompt_row(page, 4).locator("[data-action=pin]").click()
        page.wait_for_function("localStorage.pinnedOrder === '[1,2,3]'")
        page.evaluate("orca.storage.set('pinnedOrder', {future: true})")
        prompt_row(page, 4).locator("[data-action=edit]").click()
        page.locator("#remove").click()
        assert_rows(other, [1, 2, 3])
        page.locator("#undo").click()
        assert_rows(other, [1, 2, 3, 4])
        assert stored(other, PINS) == {"future": True}
        return
    if mode == "rejected":
        page.evaluate("fixture.denyKey = 'pinnedOrder'")
        move(page, PINS, 2)
        expect(page.locator("#notice.error")).to_contain_text("无法保存排序")
        assert_rows(page, [1, 2, 3, 4])
        page.evaluate("fixture.denyKey = null")
        move(page, PINS, 2)
        assert_rows(other, [2, 1, 3, 4])
        expect(page.locator("#notice.error")).to_be_hidden()
        return
    if mode == "lost_ack":
        page.evaluate("""() => {
          const set = orca.storage.set
          orca.storage.set = async (key, value) => {
            if (key !== 'pinnedOrder') return set(key, value)
            orca.storage.set = set
            await set(key, value)
            await new Promise(resolve => fixture.resume = resolve)
            throw Error('Lost acknowledgement')
          }
        }""")
        move(page, PINS, 2)
        page.wait_for_function("!!fixture.resume")
        assert_rows(other, [2, 1, 3, 4])
        prompt_row(page, 2).locator(".grip").press("ArrowDown")
        page.evaluate("fixture.resume()")
        assert_rows(other, [1, 2, 3, 4])
        assert_rows(open_panel(context), [1, 2, 3, 4])
        return

    prompt_row(page, 2).locator("[data-action=edit]").click()
    expected = [1, 2, 3, 4]
    if mode == "before_delete":
        page.evaluate("fixture.delayPins = true")
        move(other, PINS, 2)
        page.wait_for_function("localStorage.pinnedOrder === '[2,1,3,4]'")
        expected = [2, 1, 3, 4]
    page.locator("#remove").click()
    assert_rows(other, [1, 3, 4])
    page.wait_for_function("localStorage.pinnedOrder === '[1,3,4]'")
    undo = page.locator("#undo")
    if mode == "before_undo":
        page.evaluate("fixture.delayPins = true")
        move(other, PINS, 3)
        page.wait_for_function("localStorage.pinnedOrder === '[3,1,4]'")
        expected = [3, 2, 1, 4]
    if mode == "restore_failure":
        page.evaluate("fixture.denyKey = 'pinnedOrder'")
        undo.click()
        expect(page.locator("#notice.error")).to_contain_text("无法保存置顶顺序")
        assert_rows(other, [1, 3, 4])
        expect(undo).to_be_enabled()
        page.evaluate("fixture.denyKey = null")
    if mode == "during_undo":
        pause_next(page, "set")
    undo.click()
    if mode == "during_undo":
        page.wait_for_function("!!fixture.resume")
        move(page, PINS, 3)
        page.wait_for_function("""async () => (await navigator.locks.query())
            .pending.some(lock => lock.name === 'promptkit-pinnedOrder')""")
        page.evaluate("fixture.resume()")
        expected = [3, 2, 1, 4]
        page.wait_for_function("localStorage.pinnedOrder === '[3,2,1,4]'")
    expect(undo).to_be_hidden()
    assert_rows(page, expected)
    assert_rows(other, expected)
    assert_rows(open_panel(context), expected)


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for key, modes in [
            (SLOTS, ("independent", "same_number", "same_prompt")),
            (TAGS, ("independent", "conflict")),
            (PINS, ("independent", "filtered", "conflict", "independent_keys")),
            (PINS, RECOVERY),
        ]:
            for mode in modes:
                context = browser.new_context(viewport={"width": 520, "height": 620})
                errors = []
                context.on(
                    "weberror", lambda error, log=errors: log.append(error.error)
                )
                context.route("**/*", serve_panel)
                context.add_init_script(
                    SHARED.replace(
                        "event => changed(event.key)",
                        "event => { if (!fixture.delayPins || event.key !== 'pinnedOrder') changed(event.key) }",
                    )
                )
                if key == SLOTS:
                    slots(context, mode)
                elif mode == "independent_keys":
                    independent_keys(context)
                elif mode in RECOVERY:
                    pin_recovery(context, mode)
                else:
                    order(context, key, mode)
                assert not errors, errors
                context.close()
                print("OK preference", key, mode)
        browser.close()
