#!/usr/bin/env python3
"""Build a standalone preview from real terminal captures. Dev dependency: pyte."""
import base64
from datetime import datetime, timezone
from html import escape
import json
from pathlib import Path
import re

import pyte

ROOT = Path(__file__).resolve().parents[1]


def render_frame(path):
    raw = path.read_bytes()
    screen = pyte.Screen(100, 28)
    pyte.ByteStream(screen).feed(raw)
    output = []
    for y in range(28):
        row = []
        last = None
        for x in range(100):
            cell = screen.buffer[y][x]
            if not cell.data:
                continue
            color = '#'+cell.fg if re.fullmatch('[0-9a-fA-F]{6}', cell.fg) else '#eae6f0'
            background = '#'+cell.bg if re.fullmatch('[0-9a-fA-F]{6}', cell.bg) else 'transparent'
            style = f'color:{color};background:{background};font-weight:{700 if cell.bold else 400}'
            if style != last:
                if last is not None:
                    row.append('</span>')
                row.append('<span style="'+style+'">')
                last = style
            row.append(escape(cell.data))
        if last is not None:
            row.append('</span>')
        output.append(''.join(row))
    return '\n'.join(output), screen


purple, screen = render_frame(ROOT/'runtime/claude-purple-native.ansi')
original, before_screen = render_frame(ROOT/'runtime/claude-original-native.ansi')
assert screen.buffer[1][1].fg == 'b79af7', 'Actual native Clawd did not render purple'
assert before_screen.buffer[1][1].fg == 'd77757', 'Baseline was not native orange'
assert screen.buffer[24][0].fg == '9570d9', 'Actual native prompt border was not themed'
assert 'Claude Code v2.1.322' in screen.display[1]
theme_json = (ROOT/'themes/metax-purple.json').read_text()
theme_data = base64.b64encode(theme_json.encode()).decode()
page = r'''<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MetaX Purple · 原版 Claude Code 主题预览</title><style>
:root{color-scheme:dark;--bg:#15121b;--panel:#201a29;--border:#393043;--ink:#f2edf9;--muted:#b1a4c1;--purple:#b79af7}*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 75% -10%,#3f2b5944,transparent 55%),var(--bg);font:14px/1.7 -apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei','WenQuanYi Zen Hei',sans-serif;color:var(--ink)}a{color:inherit;text-decoration:none}button,input{font:inherit}a:focus-visible,label:focus-within{outline:2px solid var(--purple);outline-offset:5px}header{max-width:1264px;margin:auto;padding:26px 32px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--border)}.wordmark{font-size:18px;letter-spacing:-.7px;font-weight:600}.wordmark span{color:var(--purple)}.header-note{color:#b1a4c1;font:11px/1.5 Consolas,monospace;letter-spacing:1px}main{max-width:1264px;padding:47px 32px 32px;margin:auto}.eyebrow{color:#c6a7f5;font:11px/1.5 Consolas,monospace;letter-spacing:2px}.hero{display:flex;align-items:center;justify-content:space-between;margin-bottom:32px;gap:35px}.hero h1{font-size:36px;line-height:1.4;font-weight:550;letter-spacing:-1px;margin:12px 0 13px}.hero h1 em{font-style:normal;color:#cbb1ff}.hero p{color:var(--muted);margin:0;font-size:14px}.large-clawd{font:31px/1.2 'DejaVu Sans Mono',Consolas,monospace;white-space:pre;color:var(--purple);margin:0 40px 0 0;text-shadow:0 0 40px #ad7ef43b;flex-shrink:0}.grid{display:grid;grid-template-columns:minmax(0,1fr) 290px;gap:22px;align-items:start}.terminal-card{border:1px solid #463651;border-radius:14px;overflow:hidden;background:#16131b;box-shadow:0 25px 80px #0003}.terminal-head{padding:15px 20px;display:flex;align-items:center;gap:8px;background:#292131;border-bottom:1px solid var(--border)}.dot{width:8px;height:8px;border-radius:50%;background:#766580}.dot:nth-child(2){background:#9f80bb}.dot:nth-child(3){background:#bea2da}.terminal-head>span{margin-left:9px;color:#b7a8c6;font:11px Consolas,monospace}.switcher{display:flex;gap:6px;margin-left:auto}.switcher label{font-size:10px;padding:4px 10px;border:1px solid #554465;border-radius:5px;cursor:pointer;color:#c5b2d5}.switcher input{position:absolute;opacity:0}.switcher label:has(input:checked){background:#b79af7;color:#201729;border-color:#b79af7}.terminal-body{overflow:auto;padding:20px 20px 12px}.native{font:12px/1.4 'DejaVu Sans Mono',Consolas,monospace;white-space:pre;margin:0;width:max-content;min-width:100%;font-variant-ligatures:none;tab-size:8}.original-frame{display:none}.terminal-card:has(#original:checked) .original-frame{display:block}.terminal-card:has(#original:checked) .purple-frame{display:none}.terminal-foot{border-top:1px solid var(--border);padding:13px 20px;color:#a798b7;font-size:10px;display:flex;justify-content:space-between;gap:12px}.verified{color:#9fcbb5}.aside{display:grid;gap:17px}.panel{background:#201a29;border:1px solid var(--border);border-radius:12px;padding:20px}.panel h2{font-size:14px;font-weight:550;margin:0 0 13px}.panel p{font-size:12px;color:var(--muted);margin:10px 0 0}.status{color:#bbdbc9;font-size:11px;display:flex;align-items:center;gap:8px}.status:before{content:'';width:6px;height:6px;border-radius:50%;background:#8dbca3}.swatch{display:flex;align-items:center;gap:10px;margin:13px 0;font-size:12px;color:#c6b8d4}.swatch i{height:22px;width:22px;border:1px solid #fff1;border-radius:6px}.swatch code{margin-left:auto;color:#b5a4c6;font-size:10px}.button{display:block;text-align:center;background:#b79af7;color:#201729;border-radius:7px;padding:9px 13px;font-size:12px;font-weight:550;margin-top:18px}.command{color:#d5c3ec;background:#16121d;border:1px solid #393043;border-radius:7px;padding:11px;font:11px/1.8 Consolas,monospace;overflow-wrap:anywhere;white-space:pre-wrap;margin:12px 0 0}.scope{font-size:11px;color:#b1a4c1;margin:20px 0 0;line-height:1.9}.scope strong{color:#d4c0eb;font-weight:500}.details{margin-top:22px;border:1px solid var(--border);border-radius:10px;padding:15px 20px;background:#1b1622}.details summary{cursor:pointer;color:#c4afd9;font-size:12px}.details pre{font:12px/1.7 Consolas,monospace;white-space:pre-wrap;color:#c6b0de;margin:18px 0 0}footer{display:flex;justify-content:space-between;gap:20px;color:#82738f;font-size:10px;margin-top:28px}.note{color:#a898b7;font-size:11px;margin-top:12px}footer a{text-decoration:underline}
@media(max-width:1100px){.grid{grid-template-columns:minmax(0,1fr)}.aside{grid-template-columns:repeat(3,minmax(0,1fr))}.hero h1{font-size:31px}.large-clawd{margin-right:15px}}@media(max-width:680px){header{padding:20px}.header-note{font-size:8px;letter-spacing:0}main{padding:29px 18px}.hero{gap:12px;align-items:flex-start}.hero h1{font-size:26px}.hero p{font-size:12px}.large-clawd{font-size:15px;margin:29px 0 0}.eyebrow{font-size:9px;letter-spacing:1px}.aside{grid-template-columns:1fr}.terminal-head{padding:12px;flex-wrap:wrap}.terminal-head>span{font-size:9px}.switcher{margin-left:auto}.terminal-body{padding:16px 12px}.terminal-foot{padding:12px;font-size:9px;flex-wrap:wrap}footer{flex-direction:column;gap:5px}.native{font-size:11px}}
</style></head><body>
<header><a class="wordmark" href="#">MXPilot<span>.</span> <small style="font-size:10px;letter-spacing:2px;color:#a996be;margin-left:8px">TERMINAL</small></a><span class="header-note">METAX PURPLE / NATIVE CLAUDE CODE THEME</span></header>
<main><section class="hero"><div><div class="eyebrow">A FAMILIAR FACE. A NEW SHADE.</div><h1>熟悉的 Clawd，<br>换上<em>沐曦紫。</em></h1><p>原版 Claude Code 的本机主题实录。<br>本体、输入框与品牌强调色，一起换装。</p></div><pre class="large-clawd" aria-label="紫色 Clawd"> ▐▛███▛█
▝▜██████▀
 ▝▝   ▝▝</pre></section>
<div class="grid"><section><div class="terminal-card"><div class="terminal-head"><i class="dot"></i><i class="dot"></i><i class="dot"></i><span>claude · /data/mxpilot</span><div class="switcher"><label><input id="original" type="radio" name="theme">原版</label><label><input type="radio" name="theme" checked>沐曦紫</label></div></div><div class="terminal-body"><pre class="native purple-frame" aria-label="紫色主题真实终端捕获">{{PURPLE}}</pre><pre class="native original-frame" aria-label="原版主题真实终端捕获">{{ORIGINAL}}</pre></div><div class="terminal-foot"><span class="verified">● 本机真实 ANSI 捕获 · Claude Code 2.1.322</span><span>100 × 28 cells</span></div></div><p class="scope"><strong>这是真实终端启动画面的静态回放。</strong> 本页可离线打开；没有提交模型对话。画面中的模型与权限模式来自当前 Claude Code 配置，本次只验证主题。MXPilot 的迁移评测执行器仍指定 Codex / GPT-6.1。</p></section>
<aside class="aside"><section class="panel"><h2>MetaX Purple</h2><div class="status">原生主题已安装并验证</div><div class="swatch"><i style="background:#b79af7"></i>Clawd 本体<code>#B79AF7</code></div><div class="swatch"><i style="background:#9570d9"></i>输入边框<code>#9570D9</code></div><div class="swatch"><i style="background:#ddccff"></i>动画高光<code>#DDCCFF</code></div><div class="swatch"><i style="background:#211b2b"></i>Clawd 底色<code>#211B2B</code></div><a class="button" download="metax-purple.json" href="data:application/json;base64,{{THEME_DATA}}">下载主题 JSON ↓</a></section><section class="panel"><h2>在自己的电脑安装</h2><p>将主题 JSON 放入用户目录下：</p><pre class="command">~/.claude/themes/
  metax-purple.json</pre><p>启动 Claude Code，输入 <code>/theme</code>，选择 <strong>MetaX Purple · 沐曦紫</strong>。首次创建 themes 目录后重新启动一次。</p></section><section class="panel"><h2>也可以使用项目脚本</h2><pre class="command">python scripts/claude_theme.py
  install --activate</pre><p>脚本保存上一主题选择，支持 restore。使用原生主题机制，模型、工具和权限配置沿用已有设置。</p></section></aside></div>
<details class="details"><summary>查看完整主题配置</summary><pre>{{THEME_JSON}}</pre></details>
<footer><span>MXPilot · MetaX Purple / {{DATE}}</span><span>依据 <a href="https://code.claude.com/docs/en/terminal-config#create-a-custom-theme">Claude Code 官方主题机制</a> · Clawd 属于 Claude Code 原有界面</span></footer></main></body></html>'''
page = page.replace('{{PURPLE}}', purple).replace('{{ORIGINAL}}', original).replace('{{THEME_DATA}}', theme_data).replace('{{THEME_JSON}}', escape(theme_json)).replace('{{DATE}}', datetime.now(timezone.utc).strftime('%Y-%m-%d'))
(ROOT/'static/terminal.html').write_text(page)
(ROOT/'docs/purple-claude.html').write_text(page)
verification = {'passed': True, 'claude_version': '2.1.322', 'capture': 'native PTY, 100x28', 'no_prompt_submitted': True, 'original_clawd_color': before_screen.buffer[1][1].fg, 'purple_clawd_color': screen.buffer[1][1].fg, 'purple_input_border': screen.buffer[24][0].fg, 'theme': 'custom:metax-purple', 'captured_at': datetime.now(timezone.utc).isoformat()}
(ROOT/'docs/claude-theme-validation.json').write_text(json.dumps(verification, ensure_ascii=False, indent=2)+'\n')
print(json.dumps(verification, ensure_ascii=False, indent=2))
