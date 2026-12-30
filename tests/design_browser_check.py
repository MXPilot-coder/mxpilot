"""Read-only acceptance against the live service and exported offline view; no model/GPU jobs."""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from browser_auth import authenticate

ROOT=Path(__file__).resolve().parents[1]
BASE='http://127.0.0.1:8000'
errors=[];checks=[]
with sync_playwright() as p:
    browser=p.chromium.launch(headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1440,'height':1000})
    page.on('pageerror',lambda e:errors.append(str(e)))
    authenticate(page.context,BASE)
    assert page.request.get(BASE+'/api/session').json()['authenticated']
    checks.append('legacy browser authentication helper establishes a cookie without logging credentials')
    page.goto(BASE+'/#automation');expect(page.locator('h1')).to_have_text('Agent 自动化')
    expect(page.locator('[name=memory_mode]')).to_have_value('reviewed')
    page.locator('[name=memory_mode]').select_option('off')
    page.locator('[name=objective]').fill('只读界面验收：不提交模型任务。')
    page.wait_for_timeout(2600)
    expect(page.locator('[name=memory_mode]')).to_have_value('off')
    page.get_by_role('button',name='检索与审阅').click()
    expect(page.get_by_role('dialog',name='迁移经验')).to_be_visible()
    page.locator('#experience-search input').fill('RMSNorm')
    page.locator('#experience-search button').click()
    expect(page.locator('#experience-results')).to_be_visible()
    page.keyboard.press('Escape')
    checks.append('memory opt-out persists during polling; experience search dialog')
    page.goto(BASE+'/#learning');expect(page.get_by_role('heading',name='复用实测配置表')).to_be_visible()
    reference=page.request.get(BASE+'/api/config-reference').json()
    if reference['usable']:
        expect(page.get_by_text('环境与评测契约匹配',exact=True)).to_be_visible()
        for row in reference['recommended']:assert row['key'] in page.inner_text('main')
    page.screenshot(path=str(ROOT/'docs/design-integration-desktop.png'),full_page=True)
    checks.append('reference status and candidates match read-only API')
    mobile=browser.new_page(viewport={'width':390,'height':844})
    mobile.on('pageerror',lambda e:errors.append(str(e)))
    for route in ['automation','learning']:
        mobile.goto(BASE+'/#'+route)
        expect(mobile.locator('h1')).to_have_text('Agent 自动化' if route=='automation' else '学习与经验')
        mobile.wait_for_timeout(500)
        assert mobile.evaluate('document.documentElement.scrollWidth<=innerWidth'),route
    mobile.screenshot(path=str(ROOT/'docs/design-integration-mobile.png'),full_page=True)
    page.goto((ROOT/'docs/mxpilot-preview.html').as_uri())
    page.get_by_role('button',name='实测配置与经验').click()
    expect(page.get_by_role('heading',name='RMSNorm 配置参考')).to_be_visible()
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    checks.append('mobile pages and offline lookup tab; no horizontal overflow')
    assert not errors,errors
    record={'passed':True,'checks':checks,'javascript_errors':errors,'config_reference':reference,'scope':'UI and historical evidence; no new model or GPU call'}
    (ROOT/'docs/design-integration-browser.json').write_text(json.dumps(record,ensure_ascii=False,indent=2))
    print(json.dumps({'passed':True,'checks':checks,'javascript_errors':errors},ensure_ascii=False),flush=True)
    browser.close()
