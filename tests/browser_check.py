"""Run against a live local demo: python tests/browser_check.py [base-url]."""
import json
from pathlib import Path
import sys
import time
import zipfile
from playwright.sync_api import sync_playwright, expect
from browser_auth import authenticate

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000"
OUT = Path(__file__).resolve().parents[1]/"docs"


with sync_playwright() as p:
    browser=p.chromium.launch(headless=True,args=["--no-sandbox"])
    page=browser.new_page(viewport={"width":1440,"height":1100},device_scale_factor=1)
    authenticate(page.context, BASE)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    page.goto(BASE,wait_until="networkidle")
    expect(page.get_by_role("heading",name="研究概览")).to_be_visible()
    page.screenshot(path=str(OUT/"overview.png"),full_page=True)
    page.get_by_role("button",name="新建实验",exact=True).click()
    expect(page.get_by_role("dialog")).to_be_visible()
    page.locator("#task-title").fill("浏览器验收 · CPU 流程演练")
    page.locator("#task-mode").select_option("gpu_triton")
    expect(page.locator("#task-method")).to_have_value("rmsnorm")
    expect(page.locator("#task-method")).to_be_disabled()
    page.locator("#task-mode").select_option("cpu_smoke")
    page.screenshot(path=str(OUT/"new-experiment.png"),full_page=True)
    page.get_by_role("button",name="提交实验",exact=True).click()
    expect(page.locator(".drawer")).to_be_visible()
    expect(page.locator(".drawer").get_by_text("已完成",exact=True)).to_be_visible(timeout=90000)
    page.get_by_role("button",name="评测结果",exact=True).click()
    expect(page.locator(".drawer-content")).to_contain_text("3072")
    page.screenshot(path=str(OUT/"experiment-detail.png"),full_page=True)
    with page.expect_download() as download:
        page.locator(".drawer-head").get_by_role("link",name="导出报告").click()
    output=download.value
    output.save_as(str(OUT/"browser-export.json"))
    report=json.loads((OUT/"browser-export.json").read_text())
    assert report["run"]["result"]["speedup"] is None
    with page.expect_download() as download:
        page.locator(".drawer-head").get_by_role("link",name="实验产物").click()
    artifact_path=download.value.path()
    with zipfile.ZipFile(artifact_path) as package:
        assert "evaluator/evaluate.py" in package.namelist()
        assert json.loads(package.read("evaluator-integrity.json"))["unchanged"]
    page.keyboard.press("Escape")
    page.locator("nav").get_by_role("button",name="实验台",exact=True).click()
    page.get_by_role("textbox",name="搜索实验").fill("definitely-no-such-experiment")
    expect(page.get_by_text("没有匹配的实验")).to_be_visible()
    page.get_by_role("textbox",name="搜索实验").fill("")
    for name,heading in [("方法发现","方法发现"),("评测证据","评测证据"),("自我改进","自我改进"),("知识与来源","知识与来源"),("环境与设置","环境与设置")]:
        page.locator(f'nav [data-page="{dict(zip(["方法发现","评测证据","自我改进","知识与来源","环境与设置"],["methods","evidence","rsi","knowledge","settings"]))[name]}"]').click()
        expect(page.get_by_role("heading",name=heading,exact=True)).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), name+" overflows"
        if name=="自我改进" and page.get_by_role("button",name="修改假设",exact=True).count():
            page.get_by_role("button",name="修改假设",exact=True).first.click()
            expect(page.get_by_role("dialog",name="修订假设",exact=True)).to_be_visible()
            expect(page.locator("#repair-hypothesis")).not_to_be_empty()
            page.keyboard.press("Escape")
        page.wait_for_timeout(4000)
        page.screenshot(path=str(OUT/({"方法发现":"methods","评测证据":"evidence","自我改进":"rsi","知识与来源":"knowledge","环境与设置":"settings"}[name]+".png")),full_page=True)
    page.locator("nav").get_by_role("button",name="概览",exact=True).click()
    page.screenshot(path=str(OUT/"overview.png"),full_page=True)
    mobile=browser.new_page(viewport={"width":390,"height":844},device_scale_factor=1,is_mobile=True,has_touch=True)
    mobile.on("pageerror",lambda error:errors.append(str(error)))
    mobile.goto(BASE,wait_until="networkidle")
    assert mobile.evaluate("document.documentElement.scrollWidth <= innerWidth"), "Mobile page overflows"
    mobile.screenshot(path=str(OUT/"mobile.png"),full_page=True)
    mobile.get_by_role("button",name="展开导航").click()
    mobile.locator("nav").get_by_role("button",name="方法发现",exact=True).click()
    expect(mobile.get_by_role("heading",name="方法发现",exact=True)).to_be_visible()
    mobile.get_by_role("button",name="新建实验",exact=True).click()
    expect(mobile.get_by_role("dialog")).to_be_visible()
    mobile.keyboard.press("Escape")
    assert not errors, errors
    result={"passed":True,"checks":["desktop navigation","task creation","mode constraints","live logs","CPU result","JSON export","artifact ZIP and evaluator integrity","RSI hypothesis editor","search","mobile navigation","no horizontal overflow","no JS errors"],"browser_errors":errors}
    (OUT/"browser-validation.json").write_text(json.dumps(result,ensure_ascii=False,indent=2))
    print(json.dumps(result,ensure_ascii=False,indent=2))
    browser.close()
