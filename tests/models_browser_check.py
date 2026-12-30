"""Real browser acceptance for assets, GPU jobs, metrics and patch downloads."""
import hashlib
import io
import json
from pathlib import Path
import time
from urllib.request import Request,urlopen
import zipfile
from playwright.sync_api import sync_playwright,expect
from browser_auth import authenticate

ROOT=Path(__file__).resolve().parents[1];BASE='http://127.0.0.1:8000'
checks=[];errors=[]
def get(path):return json.load(urlopen(BASE+path,timeout=20))
def wait_run(identity):
    deadline=time.monotonic()+1200
    while time.monotonic()<deadline:
        run=get('/api/runs/'+identity)['run']
        if run['status'] not in ['queued','running']:
            assert run['status']=='completed',run.get('error');return run
        time.sleep(2)
    raise AssertionError('run deadline exceeded')
with sync_playwright() as p:
    browser=p.chromium.launch(headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1440,'height':1000});page.on('pageerror',lambda e:errors.append(str(e)))
    authenticate(page.context,BASE)
    page.goto(BASE+'/#assets');expect(page.get_by_role('heading',name='模型资产',exact=True)).to_be_visible()
    expect(page.locator('.asset-card')).to_contain_text('已校验');page.screenshot(path=str(ROOT/'docs/model-assets.png'),full_page=True)
    page.locator('[data-action="asset-download"]').click();expect(page.locator('#asset-download-form')).to_be_visible();page.keyboard.press('Escape')
    checks.append('asset page and explicit model source dialog')
    with page.expect_response(lambda r:r.url.endswith('/api/runs') and r.request.method=='POST') as response:
        page.locator('[data-action="asset-benchmark"]').first.click()
    llm=response.value.json();print('LLM',llm['id'],flush=True)
    llm=wait_run(llm['id']);result=llm['result']
    assert result['correctness'] and len(result['cases'])==4
    assert all(len(c['samples']['baseline'])==3 and len(c['samples']['candidate'])==3 for c in result['cases'])
    for c in result['cases']:
        ids=[s['token_ids'] for key in ['baseline','candidate'] for s in c['samples'][key]]
        assert all(t==ids[0] for t in ids)
    checks.append('real model four prompts three A/B repetitions token equality')
    page.get_by_role('button',name='评测结果',exact=True).click();expect(page.locator('.llm-result')).to_be_visible(timeout=15000)
    page.screenshot(path=str(ROOT/'docs/llm-result.png'),full_page=True)
    page.keyboard.press('Escape');page.goto(BASE+'/#assets');expect(page.locator('.asset-card')).to_be_visible()
    with page.expect_response(lambda r:r.url.endswith('/api/runs') and r.request.method=='POST') as response:
        page.locator('[data-action="rope-benchmark"]').first.click()
    rope=response.value.json();print('RoPE',rope['id'],flush=True);rope=wait_run(rope['id'])
    assert len(rope['result']['boundary_checks'])==12
    artifact=urlopen(BASE+'/api/runs/'+rope['id']+'/artifacts',timeout=20).read()
    with zipfile.ZipFile(io.BytesIO(artifact)) as z:
        manifest=json.loads(z.read('patch-manifest.json'))
        assert hashlib.sha256(z.read('candidate.py')).hexdigest()==manifest['files'][0]['after_sha256']
        assert json.loads(z.read('evaluator-integrity.json'))['unchanged']
        assert 'candidate.patch' in z.namelist()
    checks.append('RoPE boundary tests paired samples patch manifest hash and exported artifact')
    (ROOT/'docs/sample-rope-artifacts.zip').write_bytes(artifact)
    for mode,run in [('llm',llm),('rope',rope)]:
        export=get('/api/runs/'+run['id']+'/export');assert export['evaluator_integrity']['unchanged']
        (ROOT/f'docs/sample-{mode}-report.json').write_text(json.dumps(export,ensure_ascii=False,indent=2))
    page.keyboard.press('Escape');page.goto(BASE+'/#evidence');expect(page.locator('.llm-result')).to_be_visible()
    page.screenshot(path=str(ROOT/'docs/model-evidence.png'),full_page=True)
    mobile=browser.new_page(viewport={'width':390,'height':844});mobile.on('pageerror',lambda e:errors.append(str(e)))
    for route in ['assets','evidence']:
        mobile.goto(BASE+'/#'+route);mobile.wait_for_timeout(1200)
        assert mobile.evaluate('document.documentElement.scrollWidth<=innerWidth'),route
    mobile.goto(BASE+'/#assets');mobile.wait_for_timeout(800);mobile.screenshot(path=str(ROOT/'docs/models-mobile.png'),full_page=True)
    checks.append('desktop and mobile metrics no horizontal overflow')
    assert not errors,errors
    record={'passed':True,'checks':checks,'javascript_errors':errors,'llm_run':llm['id'],'rope_run':rope['id'],
            'llm_speedup':llm['result']['speedup'],'llm_groups':llm['result']['groups'],'rope_speedup':rope['result']['speedup']}
    (ROOT/'docs/models-browser-validation.json').write_text(json.dumps(record,ensure_ascii=False,indent=2));print(json.dumps(record,ensure_ascii=False),flush=True)
    browser.close()
