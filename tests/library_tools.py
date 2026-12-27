"""Check marketplace discovery and the two explicit actions on a synthetic host."""

import json

from panel_ui import HOST, PANEL, ROWS, URL, assert_fits, serve_panel, tool
from playwright.sync_api import expect, sync_playwright

ISSUE_FORM = "https://github.com/fawaikuangtuzhangfei/orca-workbench-prompts/issues/new"


def discovery():
    manifest = json.loads(
        (PANEL.parent / "orca-plugin.json").read_text(encoding="utf-8")
    )
    fields = [manifest[key].casefold() for key in ("name", "description", "id")]
    for query in [
        "提示词库",
        "提示词管理",
        "模板",
        "prompt library",
        "templates",
        "snippets",
    ]:
        assert any(query in field for field in fields), query
    assert manifest["id"] == "workbench-prompts"
    assert manifest["execution"] == "sandboxed-ui"
    assert manifest["capabilities"] == [{"kind": "storage:own"}]
    assert list(manifest["contributes"]) == ["panels"]


def starters(page, english):
    tool(page, "#starters")
    choices = page.locator("#starter-dialog .starter")
    expect(choices).to_have_count(3)
    expect(choices.first).to_be_focused()
    page.keyboard.press("Escape")
    expect(page.locator("#tools")).to_be_focused()
    for index, count in enumerate([1, 2, 1]):
        tool(page, "#starters")
        assert_fits(page)
        choices.nth(index).click()
        inputs = page.locator(".field-value")
        expect(inputs).to_have_count(count)
        expect(inputs.first).to_be_focused()
        expect(page.locator("#sample-actions")).to_be_hidden()
        expect(page.locator("#copy-preview")).to_be_disabled()
        for i in range(count):
            inputs.nth(i).fill(f"<private value {i}>")
        expected = page.locator("#preview").inner_text()
        assert "<private value 0>" in expected and "{{" not in expected
        assert ("<private value 1>" in expected) == (count == 2)
        page.locator("#copy-preview").click()
        assert page.evaluate("fixture.copies.pop()") == expected
        page.locator("#edit-preview").click()
        expect(page.locator("#title")).to_be_visible()
        assert "{{" in page.locator("#body").input_value()
        assert "<private" not in page.locator("#body").input_value()
        if index == 2:
            assert page.evaluate("fixture.saves") == 0
            page.locator("#save").click()
        else:
            page.keyboard.press("Escape")
    expect(page.locator(ROWS)).to_have_count(1)
    tool(page, "#export")
    [item] = page.evaluate("fixture.backup.items")
    assert item["tags"] == (["Handoff"] if english else ["交接"])
    assert "{{" in item["body"] and "<private" not in str(item)
    assert page.evaluate("fixture.saves") == 1


def feedback(page):
    page.locator("#search").fill("private query")
    assert page.evaluate("fixture.requests") == []
    for state in ["opened", "cancelled", "consent-unavailable", "error", "absent"]:
        page.evaluate("state => fixture.response = state", state)
        if state == "absent":
            page.evaluate("delete window.orca.shell")
        tool(page, "#feedback")
        link = page.locator("#feedback-dialog textarea")
        if state in {"opened", "cancelled"}:
            expect(page.locator("#tools")).to_be_focused()
            expect(link).to_have_count(0)
        else:
            expect(link).to_be_focused()
            expect(link).to_have_value(ISSUE_FORM)
            page.keyboard.press("Escape")
            expect(page.locator("#tools")).to_be_focused()
        expect(page.locator("#search")).to_have_value("private query")
    assert page.evaluate("fixture.requests") == [[ISSUE_FORM]] * 4
    assert page.evaluate("fixture.copies") == []
    assert page.evaluate("fixture.saves") == 1


def run():
    discovery()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for locale, width in [("zh-CN", 250), ("en-US", 280)]:
            page = browser.new_page(viewport={"width": width, "height": 430})
            page.set_default_timeout(3000)
            errors = []
            page.on("pageerror", lambda err, log=errors: log.append(err))
            page.route("**/*", serve_panel)
            page.add_init_script(
                HOST.replace("zh-CN", locale)
                + """
              fixture.requests = []
              orca.shell = {
                async openExternal(...args) {
                  fixture.requests.push(args)
                  if (fixture.response === 'error') throw Error('offline')
                  return { opened: fixture.response === 'opened', reason: fixture.response }
                }
              }
            """
            )
            page.goto(URL)
            starters(page, locale == "en-US")
            feedback(page)
            assert not errors, errors
            page.close()
            print("OK marketplace terms, original templates and feedback", locale)
        browser.close()


if __name__ == "__main__":
    run()
