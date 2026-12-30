"""Check offline and served native-theme previews; submit no agent task."""
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, args=["--no-sandbox"])
    page = browser.new_page(viewport={"width": 1440, "height": 1100})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    for url in [(ROOT/"docs/purple-claude.html").as_uri(), "http://127.0.0.1:8000/terminal.html"]:
        page.goto(url, wait_until="networkidle")
        expect(page.get_by_role("heading", name="熟悉的 Clawd， 换上沐曦紫。")).to_be_visible()
        expect(page.locator(".purple-frame")).to_be_visible()
        page.get_by_label("原版", exact=True).check()
        expect(page.locator(".original-frame")).to_be_visible()
        expect(page.locator(".purple-frame")).not_to_be_visible()
        page.get_by_label("沐曦紫", exact=True).check()
        expect(page.locator(".purple-frame")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        with page.expect_download() as event:
            page.get_by_role("link", name="下载主题 JSON ↓").click()
        downloaded = json.loads(Path(event.value.path()).read_text())
        assert downloaded["overrides"]["clawd_body"] == "#b79af7"
    page.screenshot(path=str(ROOT/"docs/purple-claude.png"), full_page=True)
    page.goto("http://127.0.0.1:8000/#settings", wait_until="networkidle")
    expect(page.get_by_role("link", name="查看终端形象")).to_be_visible()
    mobile = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    mobile.goto((ROOT/"docs/purple-claude.html").as_uri(), wait_until="networkidle")
    expect(mobile.locator(".purple-frame")).to_be_visible()
    assert mobile.evaluate("document.documentElement.scrollWidth <= innerWidth")
    mobile.screenshot(path=str(ROOT/"docs/purple-claude-mobile.png"), full_page=True)
    assert not errors, errors
    result = {"passed": True, "checks": ["offline HTML", "served HTML", "native before/after toggle", "theme JSON download", "workbench entry", "mobile layout", "no document overflow", "no JavaScript errors"]}
    (ROOT/"docs/theme-browser-validation.json").write_text(json.dumps(result, ensure_ascii=False, indent=2)+"\n")
    print(json.dumps(result, ensure_ascii=False, indent=2))
    browser.close()
