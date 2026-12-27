"""Exercise the real panel with synthetic read failures and interrupted writes."""

from concurrent_windows import SHARED, edit, open_panel
from panel_ui import ROWS, assert_fits, library, prompt_row, seed, serve_panel, tool
from playwright.sync_api import expect, sync_playwright

# Enforce the host's limit on the whole, formatted storage object. Chromium
# alone measures a different quantity and would allow an extra generation.
QUOTA = (
    SHARED
    + """
const put = orca.storage.set
orca.storage.set = async (key, value) => {
  if (key === 'library' && fixture.freeze) {
    fixture.staged = true
    await new Promise(() => {})
  }
  const state = Object.fromEntries(Object.entries(localStorage).map(([k,v]) => [k, JSON.parse(v)]))
  state[key] = value
  if (new TextEncoder().encode(JSON.stringify(state, null, 2)).length > 5 * 1024 * 1024) {
    fixture.full = true
    throw Error('Storage full')
  }
  return put(key, value)
}
"""
)


def failed_read(context, fault):
    page = open_panel(context)
    seed(page, library(("A", "one", []), ("B", "two", [])))
    before = page.evaluate("localStorage.library")
    page.locator("#new").click()
    page.locator("#title").fill("C")
    page.locator("#body").fill("three")
    page.evaluate(
        """fault => {
          const get = orca.storage.get
          let remaining = fault === 'once' ? 1 : 2
          orca.storage.get = async key => {
            if (key !== 'library' || remaining-- <= 0) return get(key)
            if (fault === 'reject') throw Error('Offline')
            return null
          }
          fixture.restore = () => { orca.storage.get = get }
        }""",
        fault,
    )
    page.locator("#save").click()
    expect(page.locator("#notice.error")).to_contain_text("无法读取")
    expect(page.locator("#body")).to_have_value("three")
    assert page.evaluate("localStorage.library") == before
    page.evaluate("fixture.restore()")
    page.locator("#save").click()
    expect(page.locator(ROWS)).to_have_count(3)
    verify(open_panel(context), ["one", "two", "three"])


def verify(page, bodies):
    tool(page, "#export")
    assert page.evaluate("fixture.backup.items.map(i => i.body)") == bodies
    assert page.evaluate("fixture.copies") == []


def unconfirmed(context, action):
    page = open_panel(context)
    if action == "curated":
        page.locator(".sample").first.click()
        page.locator("#edit-preview").click()
    else:
        seed(page, library(("A", "one", []), ("B", "two", [])))
    if action == "delete":
        prompt_row(page, 1).locator("[data-action=edit]").click()
    elif action != "curated":
        edit(page, 1 if action == "edit" else None, "three")
    page.evaluate("""() => {
      const {get, set} = orca.storage
      orca.storage.set = async (key, value) => {
        await set(key, value)
        if (key !== 'library') return
        orca.storage.set = set
        orca.storage.get = async key => {
          if (key !== 'library') return get(key)
          orca.storage.get = get
          return null
        }
        throw Error('Lost acknowledgement')
      }
    }""")
    submit = page.locator("#remove" if action == "delete" else "#save")
    submit.click()
    expect(page.locator("#notice.error")).to_contain_text("无法确认保存结果")
    saved = page.evaluate("localStorage.library")
    if action == "curated":
        page.locator("#tags").fill("new tag")
        page.locator("#tags").press("Enter")
        submit.click()
        expect(page.locator("#notice.error")).to_contain_text("复制草稿")
        expect(page.locator("#selected-tags")).to_contain_text("new tag")
        assert page.evaluate("localStorage.library") == saved
        expect(open_panel(context).locator(ROWS)).to_have_count(1)
        return
    if action == "changed":
        page.locator("#body").fill("extra edits")
        submit.click()
        expect(page.locator("#notice.error")).to_contain_text("复制草稿")
        expect(page.locator("#body")).to_have_value("extra edits")
    else:
        submit.click()
        expect(page.locator("#library")).to_be_visible()
    assert page.evaluate("localStorage.library") == saved
    expected = {"delete": ["two"], "edit": ["three", "two"]}
    verify(open_panel(context), expected.get(action, ["one", "two", "three"]))
    if action == "delete":
        page.locator("#undo").click()
        expect(page.locator(ROWS)).to_have_count(2)
        verify(open_panel(context), ["one", "two"])


def edit_title(page, title):
    prompt_row(page, 2).locator("[data-action=edit]").click()
    page.locator("#title").fill(title)
    page.locator("#save").click()


def unused(page):
    return page.evaluate("""() => {
      const head = JSON.parse(localStorage.library)
      return Object.keys(localStorage).filter(k =>
        k.startsWith('part-') && !k.startsWith('part-' + head.revision + '-')).length
    }""")


def interrupted(context, legacy):
    page = open_panel(context)
    bulk = "x" * 1010000
    seed(page, library(("A", bulk, []), ("B", "small", [])), via_file=True)
    head = page.evaluate("localStorage.library")
    count = page.evaluate("JSON.parse(localStorage.library).count")
    if legacy:
        # Two uncoordinated old panels left chunks before publishing.
        page.evaluate("""() => {
          const {revision, count} = JSON.parse(localStorage.library)
          for (const old of ['1-2-3-4', '5-6-7-8']) {
            for (let i = 0; i < count; i++) {
              localStorage['part-' + old + '-' + i] = localStorage['part-' + revision + '-' + i]
            }
          }
        }""")
        edit_title(page, "replacement")
        expect(page.locator("#recover")).to_be_visible()
        expect(page.locator("#recover-cancel")).to_be_focused()
        assert page.evaluate("fixture.full")
        assert_fits(page)
        page.keyboard.press("Escape")
        expect(page.locator("#title")).to_have_value("replacement")
        assert unused(page) == 2 * count
        page.locator("#save").click()
        page.locator("#recover-clear").click()
        page.wait_for_function(
            "n => Object.keys(localStorage).filter(k => k.startsWith('part-')).length === n",
            arg=count,
        )
        expect(page.locator("#title")).to_have_value("replacement")
        assert page.evaluate("localStorage.library") == head
        page.locator("#save").click()
    else:
        page.close()
        for i in range(2):
            page = open_panel(context)
            page.evaluate("fixture.freeze = true")
            edit_title(page, f"interrupted {i}")
            page.wait_for_function("fixture.staged")
            assert page.evaluate("localStorage.library") == head
            assert unused(page) == count
            page.close()
        page = open_panel(context)
        edit_title(page, "replacement")
        assert not page.evaluate("fixture.full")
    expect(prompt_row(page, 2)).to_contain_text("replacement")
    assert unused(page) == 0
    reader = open_panel(context)
    verify(reader, [bulk, "small"])
    assert reader.evaluate("fixture.backup.items[1].title") == "replacement"


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for case in (
            "once",
            "twice",
            "reject",
            "new",
            "edit",
            "delete",
            "changed",
            "curated",
            "interrupted",
            "legacy",
            "legacy-en",
        ):
            context = browser.new_context(viewport={"width": 250, "height": 560})
            errors = []
            context.on("weberror", lambda e, log=errors: log.append(e.error))
            context.route("**/*", serve_panel)
            context.add_init_script(
                QUOTA + ("\norca.locale = 'en'" if case == "legacy-en" else "")
            )
            if case in ("once", "twice", "reject"):
                failed_read(context, case)
            elif case in ("new", "edit", "delete", "changed", "curated"):
                unconfirmed(context, case)
            else:
                interrupted(context, case.startswith("legacy"))
            assert not errors, errors
            context.close()
            print("OK recovery", case)
        browser.close()
