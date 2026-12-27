"""Exercise both panel languages against a simulated asynchronous Orca handshake."""

from panel_ui import HOST, ROWS, URL, assert_fits, serve_panel, tool
from playwright.sync_api import expect, sync_playwright

# Until the first bridge round trip, the host exposes Chromium's locale.
# On reload, simulate a locale change without touching the prompt library.
LOCALE_HOST = (
    HOST
    + """
orca.locale = navigator.language
const read = orca.storage.get
orca.storage.get = async key => {
  const value = await read(key)
  orca.locale = sessionStorage.getItem('uiLocale') || 'en-GB'
  return value
}
"""
)


def check_english(page):
    # Only use this assertion with English fixtures. Never translate user input.
    assert page.evaluate(r"""() => {
        const text = [document.title, document.body.textContent]
        for (const el of document.querySelectorAll('[title],[aria-label],[placeholder]')) {
            text.push(el.title, el.getAttribute('aria-label'), el.placeholder)
        }
        return !/\p{Script=Han}/u.test(text.join(''))
    }""")
    assert_fits(page)


def featured(page):
    expect(page.locator("#browse-all")).to_have_text("All 11")
    expect(page.locator("html")).to_have_attribute("lang", "en")
    check_english(page)
    page.locator("#browse-all").click()
    rows = page.locator("#sample-list .sample")
    expect(rows).to_have_count(11)
    check_english(page)
    rows.first.click()
    expect(page.locator("#credit")).to_contain_text("Adapted from @Khazix0918")
    check_english(page)
    page.locator("#source").click()
    assert page.evaluate("fixture.copies.pop()") == (
        "https://x.com/Khazix0918/status/2122268349707219333"
    )
    page.locator("#back").click()
    page.locator("#import-curated").click()
    expect(page.locator(ROWS)).to_have_count(11)
    expect(page.locator("#tags-list [aria-pressed=true]")).to_have_text(
        "Khazix prompts"
    )
    check_english(page)
    page.locator("#featured").click()
    expect(page.locator("#curated-summary")).to_contain_text("All imported")
    page.locator("#import-curated").click()
    expect(page.locator(ROWS)).to_have_count(11)
    assert page.evaluate("fixture.saves") == 1


def edit_and_copy(page):
    page.locator("#new").click()
    page.locator("#save").click()
    expect(page.locator("#notice")).to_contain_text("Enter a title")
    page.locator("#title").fill("Example")
    page.locator("#save").click()
    expect(page.locator("#notice")).to_contain_text("Enter the prompt text")
    page.locator("#insert-field").click()
    expect(page.locator("#body")).to_have_value("{{field}}")
    page.locator("#body").fill("Test {{module}}.")
    page.locator("#tags").fill("work")
    page.locator("#save").click()
    expect(page.locator("#tag-help")).to_contain_text("Confirm the tag")
    page.locator("#tags").press("Enter")
    expect(page.locator("#tag-help")).to_contain_text("commas")
    check_english(page)
    page.locator("#save").click()
    page.locator("#search").fill("Example")
    page.locator("#search").press("Shift+Enter")
    expect(page.locator(".field-value")).to_have_attribute(
        "placeholder", "Enter module"
    )
    page.locator(".field-value").fill("Cart")
    page.locator("#copy-preview").click()
    assert page.evaluate("fixture.copies.pop()") == "Test Cart."
    check_english(page)
    page.keyboard.press("Escape")
    page.locator(".row-title").first.click()
    page.locator("#prompt-tools").click()
    page.locator("#duplicate").click()
    expect(page.locator("#title")).to_have_value("Example (copy)")
    page.locator("#cancel").click()
    tool(page, "#import")
    page.locator("#import-json").fill("{")
    expect(page.locator("#summary")).to_contain_text("Invalid JSON")
    check_english(page)
    page.locator("#cancel").click()


def change_locale(page):
    tool(page, "#export")
    backup = page.evaluate("fixture.backup")
    page.evaluate("sessionStorage.setItem('uiLocale', 'zh-Hant-TW')")
    page.reload()
    expect(page.locator("#featured")).to_have_text("精选")
    expect(page.locator("html")).to_have_attribute("lang", "zh-CN")
    page.locator("#featured").click()
    expect(page.locator("#sample-list .sample").first).to_contain_text("第一性原理")
    page.locator("#back").click()
    tool(page, "#export")
    assert page.evaluate("fixture.backup") == backup
    assert page.evaluate("fixture.saves") == 0
    page.evaluate("sessionStorage.setItem('uiLocale', 'fr-FR')")
    page.reload()
    expect(page.locator("#new")).to_have_text("New")
    expect(page.locator("#search")).to_be_visible()
    check_english(page)
    assert page.evaluate("fixture.saves") == 0


def run():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for width, theme in [(250, "light"), (320, "dark")]:
            page = browser.new_page(
                viewport={"width": width, "height": 540},
                locale="zh-CN",
                color_scheme=theme,
            )
            errors = []
            page.on("pageerror", lambda error, log=errors: log.append(error))
            page.route("**/*", serve_panel)
            page.add_init_script(LOCALE_HOST)
            page.set_default_timeout(4000)
            if theme == "dark":
                page.add_init_script("""document.addEventListener('DOMContentLoaded', () => {
                    const root = document.documentElement
                    root.className = 'dark'
                    root.style.cssText = '--orca-background:#1c1e23;--orca-foreground:#e5e7eb;--orca-muted-foreground:#a4aab5;--orca-border:#363941'
                })""")
            page.goto(URL)
            featured(page)
            edit_and_copy(page)
            change_locale(page)
            assert not errors, errors
            page.close()
            print("OK locale, English collection and data preservation", width, theme)
        browser.close()


if __name__ == "__main__":
    run()
