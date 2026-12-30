"""Browser check of the learning page, token prompt and slim state against a scratch server: python tests/learning_browser_check.py URL TOKEN"""
import json
import sys
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

BASE = sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.1:8000'
TOKEN = sys.argv[2] if len(sys.argv)>2 else Path(os.environ.get('MXPILOT_TEST_TOKEN_FILE',str(Path(__file__).resolve().parents[1]/'runtime/access-token'))).read_text().strip()
errors, console_errors, unauthorized = [], [], []
with sync_playwright() as p:
    browser = p.chromium.launch()
    for name, viewport in [("desktop", {"width": 1440, "height": 950}), ("mobile", {"width": 390, "height": 844})]:
        page = browser.new_page(viewport=viewport)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" and "401" not in m.text else None)
        page.on("response", lambda r: unauthorized.append((r.request.method, r.url.replace(BASE, ""))) if r.status == 401 else None)
        page.goto(BASE + "/#learning")
        expect(page.locator("h1")).to_have_text("学习与经验", timeout=15000)
        expect(page.get_by_text("模型 id 路由状态")).to_be_visible()
        expect(page.get_by_text("已暂停模型调用")).to_be_visible()
        expect(page.get_by_text("环境故障").first).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"), f"{name}: horizontal overflow"
        expect(page.get_by_text('没有任何条目会被标为 verified',exact=False)).to_be_visible()
        page.screenshot(path=f"/tmp/learning-{name}.png", full_page=True)
        if name == "desktop":
            # RSI page: only findings remain in the to-do list, environment faults are explained and collapsed
            page.goto(BASE + "/#rsi")
            expect(page.get_by_text("条记录属于环境故障")).to_be_visible(timeout=10000)
            badge = page.locator(".nav-button.active .nav-count").inner_text()
            # The live demo database can contain additional reviewed findings after a
            # previous run; verify the counter is numeric and excludes infrastructure
            # records instead of hard-coding one fixture's count.
            expected = page.evaluate("fetch('/api/state').then(r=>r.json()).then(s=>s.proposals.filter(p=>p.status!=='retest_passed'&&p.domain!=='infrastructure').length)")
            assert int(badge) == expected, f"RSI badge should count findings only, got {badge}, expected {expected}"
            # a write prompts for the token once, then goes through
            page.goto(BASE + "/#automation")
            page.get_by_role("button", name="检查工具链").click()
            expect(page.get_by_text("输入访问令牌")).to_be_visible(timeout=10000)
            page.fill("#token-input", "wrong-token-" + "x" * 20)
            page.get_by_role("button", name="验证").click()
            expect(page.get_by_text("令牌不正确")).to_be_visible()
            page.fill("#token-input", TOKEN)
            page.get_by_role("button", name="验证").click()
            expect(page.get_by_text("输入访问令牌")).to_have_count(0, timeout=10000)
            cookies = {c["name"]: c for c in page.context.cookies()}
            assert cookies["mxpilot_token"]["httpOnly"], "token cookie must be HttpOnly"
            assert "mxpilot_token" not in page.evaluate("document.cookie"), "page scripts must not read the token"
        page.close()
    browser.close()
assert not errors, errors
assert not console_errors, console_errors
# The only 401 allowed is the wrong token typed on purpose; an unexpected one would mean a write went out without a session.
assert unauthorized == [("POST", "/api/session")], unauthorized
print(json.dumps({"ok": True, "script_errors": 0, "console_errors": 0}))
