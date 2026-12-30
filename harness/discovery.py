"""Scheduled public research discovery and explainable small-GPU screening."""
import base64
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import hashlib
import json
import math
from pathlib import Path
import re
import threading
import time
from urllib.parse import quote, urlencode
import xml.etree.ElementTree as ET

from .knowledge import Knowledge
from .research_http import PublicHTTP
from .store import now

QUERIES = [
    ('speculative', '"speculative decoding" in:name,description stars:>50 archived:false'),
    ('kernels', 'triton kernel in:name,description stars:>100 archived:false'),
    ('inference', 'LLM inference engine in:name,description stars:>200 archived:false'),
    ('agent-harness', 'agent evaluation harness in:name,description stars:>50 archived:false'),
    ('quantization', 'LLM quantization inference in:name,description stars:>100 archived:false'),
    ('metax', 'org:MetaX-MACA archived:false'),
]
WATCHLIST = ['vllm-project/vllm', 'sgl-project/sglang', 'SafeAILab/EAGLE', 'z-lab/dflash',
             'flashinfer-ai/flashinfer', 'Dao-AILab/flash-attention', 'MetaX-MACA/vLLM-metax',
             'karpathy/autoresearch', 'laude-institute/harbor']
DEFAULTS = {'enabled': True, 'interval_hours': 6, 'max_cards': 1, 'vram_gib': 15.25,
            'per_query': 6, 'enrich_limit': 8, 'minimum_score': 35}
CATEGORY_TERMS = {
    '推测解码': ['speculative', 'speculation', 'drafting', 'eagle', 'dflash', 'prompt lookup', 'ngram'],
    '算子优化': ['triton', 'kernel', 'flashattention', 'flash attention', 'flashinfer', 'rmsnorm', 'tilelang'],
    '量化与模型适配': ['quantization', 'quantized', 'awq', 'gptq', 'model adaptation', 'fp8', 'int4'],
    '推理框架': ['inference', 'serving', 'vllm', 'sglang', 'tensorrt'],
    'Agent / Harness': ['harness', 'agent evaluation', 'coding agent', 'autoresearch'],
}


def stable_id(kind, value):
    return kind+'-'+hashlib.sha256(value.lower().encode()).hexdigest()[:16]


def repo_from_url(url):
    match = re.match(r'https?://github\.com/([\w.-]+/[\w.-]+)', str(url), re.I)
    return match.group(1).removesuffix('.git') if match else None


def age_days(value, current=None):
    try:
        stamp = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
        return max(0, ((current or datetime.now(timezone.utc))-stamp).total_seconds()/86400)
    except (ValueError, TypeError):
        return None


def resource_signals(text):
    """Only explicit local requirement sentences count as resource declarations."""
    cards, memory, evidence = [], [], []
    for line in text.splitlines():
        line = re.sub(r'<[^>]+>', '', line).strip()
        if not re.search(r'(?i)\b(require[sd]?|minimum|at least|single[- ]gpu|single[- ]card)\b', line):
            continue
        if re.search(r'(?i)\b(train|training|pretrain)\w*\b|(?:does? not|doesn.t|no need to|without|not)\s+(?:require|need)', line):
            continue
        match = re.search(r'(?i)(?:requires?|minimum(?: of)?|at least)\s+(\d+)\s*(?:x\s*)?(?:GPUs?|cards?)', line)
        if match:
            cards.append(int(match.group(1))); evidence.append(line[:240])
        elif re.search(r'(?i)single[- ](?:GPU|card)', line):
            cards.append(1); evidence.append(line[:240])
        match = re.search(r'(?i)(?:requires?|minimum(?: of)?|at least)\s+(\d+(?:\.\d+)?)\s*(?:GB|GiB)\s+(?:of\s+)?(?:GPU\s+memory|VRAM)', line)
        if match:
            memory.append(float(match.group(1))); evidence.append(line[:240])
    return {'declared_min_cards': min(cards) if cards else None, 'declared_min_vram_gib': min(memory) if memory else None,
            'resource_evidence': list(dict.fromkeys(evidence))[:4],
            'confidence': 'source-reported' if cards or memory else 'unknown',
            'warning': 'README declarations may describe one example, not a universal minimum; unknown requirements require a probe.'}


def screen(candidate, profile, environment=None, current=None):
    text = ' '.join([candidate.get('title', ''), candidate.get('description', ''), ' '.join(candidate.get('topics', [])), candidate.get('readme_excerpt', '')]).lower()
    categories, hits = [], []
    for name, terms in CATEGORY_TERMS.items():
        found = [t for t in terms if t in text]
        if found:
            categories.append(name); hits.extend(found)
    resources = candidate.get('resources') or resource_signals('')
    reasons, gates, unknown = [], [], []
    cards = int(profile['max_cards']); memory = float(profile['vram_gib'])
    devices = (environment or {}).get('devices', [])
    if devices:
        cards = min(cards, len(devices))
        memory = min(memory, min(float(d['memory_gib']) for d in devices[:cards]))
    relevance = min(30, len(set(hits))*4 + (8 if categories else 0))
    age = age_days(candidate.get('pushed_at') or candidate.get('published_at'), current)
    freshness = 20 if age is not None and age <= 7 else 16 if age is not None and age <= 30 else 10 if age is not None and age <= 90 else 4 if age is not None and age <= 365 else 0
    stars = max(0, candidate.get('stars') or 0)
    popularity = round(min(10, math.log10(1+stars)*2), 2)
    evidence = (5 if candidate.get('commit') else 0)+(4 if candidate.get('has_tests') else 0)+(3 if candidate.get('has_benchmark') else 0)+(3 if candidate.get('license') else 0)
    feasibility = 12
    if '算子优化' in categories:
        feasibility += 8; reasons.append('算子可以优先拆成少量 shape 的单设备验证；属于规则推断，尚未编译')
    if 'prompt lookup' in text or 'ngram' in text:
        feasibility += 5; reasons.append('检测到免 draft 权重方向，可优先探测最小端到端用例')
    if 'metax' in text or 'maca' in text:
        feasibility += 5; reasons.append('检测到沐曦生态线索；仍需核对实际版本与硬件')
    if re.search(r'ptx|cuda[- ]only|nvidia[- ]only|tensorrt|hopper|blackwell|sm_90|sm_100|wgmma|tma\b', text):
        feasibility -= 8; unknown.append('含 NVIDIA 架构或工具链线索，需要替换/验证，不能直接推断兼容')
    if resources['declared_min_cards'] is not None and resources['declared_min_cards'] > cards:
        gates.append(f"公开用例声明至少 {resources['declared_min_cards']} 卡，超出 {cards} 卡预算")
    if resources['declared_min_vram_gib'] is not None and resources['declared_min_vram_gib'] > memory:
        gates.append(f"公开用例声明显存至少 {resources['declared_min_vram_gib']} GiB，超出每卡 {memory} GiB")
    if not categories:
        gates.append('没有匹配到本项目的推理/算子/迁移 Harness 主题')
    if candidate.get('archived'):
        gates.append('上游仓库已归档')
    if candidate['kind'] == 'repository' and not candidate.get('license'):
        gates.append('未确认公开代码许可证，暂不进入自动代码迁移')
    if candidate['kind'] == 'paper' and not candidate.get('repository'):
        gates.append('论文暂未关联代码仓库，保留为阅读线索')
    if resources['declared_min_cards'] is None:
        unknown.append('最小卡数未确认')
    if resources['declared_min_vram_gib'] is None:
        unknown.append('显存需求未确认')
    if not candidate.get('commit') and candidate['kind'] == 'repository':
        unknown.append('尚未锁定上游 commit')
    if not candidate.get('enriched') and candidate['kind'] == 'repository':
        unknown.append('本轮只抓取仓库元数据，尚未检查 README/测试入口')
    if not candidate.get('has_benchmark'):
        unknown.append('尚未确认可运行评测入口')
    reasons += [f'主题匹配：{", ".join(categories) or "无"}', f'最近代码/论文时间距采集约 {age:.0f} 天' if age is not None else '缺少可判定的新鲜度时间', f'公开 stars {stars}，仅代表累计关注，不等于近期增长']
    components = {'relevance': relevance, 'freshness': freshness, 'popularity': popularity,
                  'evidence': evidence, 'feasibility': max(0, min(25, feasibility))}
    total = round(sum(components.values()), 2)
    decision = 'defer' if gates else 'shortlist' if total >= profile['minimum_score'] else 'watch'
    return {'score': total, 'components': components, 'decision': decision, 'categories': categories,
            'reasons': reasons, 'gates': gates, 'unknowns': unknown,
            'budget': {'cards': cards, 'vram_gib_per_card': memory, 'environment_fingerprint': (environment or {}).get('fingerprint')},
            'status': 'not_run', 'confidence': 'rule-inferred', 'policy_version': 'small-gpu-v1',
            'notice': '筛选优先级，不是迁移成功、性能收益或硬件兼容证明。'}


class Discovery:
    def __init__(self, root, store, runtime, environment=lambda: None):
        self.root, self.store, self.runtime = Path(root), store, Path(runtime)
        self.environment = environment
        self.knowledge = Knowledge(root)
        self.lock = threading.RLock()
        self.active = None
        self.knowledge_job = None
        self.stop = threading.Event()
        for scan in self.store.all('scan'):
            if scan['status'] == 'running':
                self.store.update('scan', scan['id'], status='interrupted', finished_at=now())

    def settings(self):
        return {**DEFAULTS, **(self.store.get('discovery-settings', 'main') or {}), 'id': 'main'}

    def configure(self, data):
        values = self.settings()
        for key in DEFAULTS:
            if key in data:
                values[key] = data[key]
        if not isinstance(values['enabled'], bool):
            raise ValueError('enabled 必须为布尔值')
        for key, low, high in [('interval_hours', 1, 168), ('max_cards', 1, 16), ('vram_gib', 1, 256), ('per_query', 1, 10), ('enrich_limit', 1, 24), ('minimum_score', 0, 100)]:
            if isinstance(values[key], bool) or not isinstance(values[key], (int, float)) or not low <= values[key] <= high:
                raise ValueError(f'{key} 超出允许范围 {low}–{high}')
        for key in ['max_cards', 'per_query', 'enrich_limit']:
            if int(values[key]) != values[key]:
                raise ValueError(f'{key} 必须是整数')
            values[key] = int(values[key])
        values['updated_at'] = now()
        self.store.put('discovery-settings', values)
        return values

    def state(self):
        scans = self.store.all('scan')
        latest = scans[0] if scans else None
        candidates = sorted(self.store.all('candidate'), key=lambda c: (-c.get('screening', {}).get('score', 0), c['id']))
        visible = []
        for candidate in candidates[:80]:
            item = dict(candidate)
            if item.get('readme_excerpt'):
                item['readme_excerpt'] = item['readme_excerpt'][:1200]
            item['knowledge'] = item.get('knowledge', [])[:3]
            visible.append(item)
        return {'settings': self.settings(), 'active_id': self.active, 'latest': latest, 'history': scans[:12],
                'candidate_count': len(candidates), 'candidates': visible,
                'knowledge_job': self.knowledge_job,
                'scheduler': 'server-owned; runs while server is alive',
                'queries': [{'category': kind, 'query': q} for kind, q in QUERIES]}

    def start_scan(self, trigger='manual'):
        with self.lock:
            if self.active:
                raise ValueError('检索任务仍在执行中')
            scan = {'id': self.store.id('scan'), 'created_at': now(), 'status': 'running', 'trigger': trigger,
                    'profile': self.settings(), 'environment': self.environment(), 'finished_at': None,
                    'counts': {}, 'providers': [], 'errors': [], 'policy_version': 'small-gpu-v1'}
            self.active = scan['id']
            self.store.put('scan', scan)
            threading.Thread(target=self._run, args=(scan,), daemon=True).start()
            return scan

    def _run(self, scan):
        folder = self.runtime/'discovery'/scan['id'];folder.mkdir(parents=True, exist_ok=True)
        client = PublicHTTP(self.runtime/'research-cache')
        errors, found, profile = [], {}, scan['profile']
        def repo(item, origin):
            name = item['full_name'];identity = stable_id('repo', name)
            record = {'id': identity, 'kind': 'repository', 'repository': name, 'url': item['html_url'],
                      'title': name, 'description': item.get('description') or '', 'stars': item.get('stargazers_count', 0),
                      'forks': item.get('forks_count', 0), 'pushed_at': item.get('pushed_at'), 'default_branch': item.get('default_branch'),
                      'topics': item.get('topics', []), 'language': item.get('language'), 'archived': item.get('archived', False),
                      'license': (item.get('license') or {}).get('spdx_id'), 'observed_at': client.observations[-1]['observed_at'] if client.observations else now(), 'scan_id': scan['id'],
                      'created_at': now(), 'origins': [origin], 'evidence_status': 'source-reported', 'enriched': False}
            if record['license'] in ['NOASSERTION', 'OTHER']:
                record['license'] = None
            if identity in found:
                found[identity]['origins'].append(origin)
            else:
                found[identity] = record
        def collect(kind, function):
            try:
                return function()
            except Exception as exc:
                errors.append({'provider': kind, 'error': str(exc)[:350]})
                return None
        try:
            self.store.event(scan['id'], 'collect', '检索 GitHub、arXiv 与公开论文线索；来源故障会单独记录')
            # Six repository-search calls stay below the anonymous 10/min search quota.
            for category, query in QUERIES:
                response = collect('github-search:'+category, lambda q=query: client.json('https://api.github.com/search/repositories?'+urlencode({'q': q, 'sort': 'updated', 'order': 'desc', 'per_page': profile['per_query']})))
                if response:
                    for item in response.get('items', []):
                        repo(item, {'type': 'github-search', 'query': query, 'category': category})
            for name in WATCHLIST:
                response = collect('github-watchlist:'+name, lambda n=name: client.json('https://api.github.com/repos/'+n))
                if response:
                    repo(response, {'type': 'watchlist-refresh', 'repository': name})
            papers = []
            atom = collect('arxiv', lambda: client.get('https://export.arxiv.org/api/query?'+urlencode({'search_query': '(ti:"speculative decoding" OR ti:"inference optimization" OR ti:"GPU kernel")', 'start': 0, 'max_results': 12, 'sortBy': 'submittedDate', 'sortOrder': 'descending'}), accept='application/atom+xml'))
            if atom:
                namespace = {'a': 'http://www.w3.org/2005/Atom'}
                try:
                    for entry in ET.fromstring(atom).findall('a:entry', namespace):
                        url = entry.findtext('a:id', '', namespace).replace('http://', 'https://')
                        summary = ' '.join(entry.findtext('a:summary', '', namespace).split())
                        title = ' '.join(entry.findtext('a:title', '', namespace).split())
                        repos = re.findall(r'https?://github\.com/[\w.-]+/[\w.-]+', summary)
                        papers.append({'id': stable_id('paper', url), 'kind': 'paper', 'url': url, 'title': title,
                                       'description': summary[:1800], 'published_at': entry.findtext('a:published', '', namespace),
                                       'repository': repo_from_url(repos[0]) if repos else None, 'stars': 0, 'observed_at': client.observations[-1]['observed_at'], 'origins': [{'type': 'arxiv-api'}]})
                except ET.ParseError as exc:
                    errors.append({'provider': 'arxiv', 'error': str(exc)})
            daily = collect('hf-daily-papers', lambda: client.json('https://huggingface.co/api/daily_papers?limit=20'))
            for item in (daily if isinstance(daily, list) else []):
                paper = item.get('paper', {})
                title = paper.get('title', '')
                description = paper.get('summary', '')
                if not any(t in (title+' '+description).lower() for terms in CATEGORY_TERMS.values() for t in terms):
                    continue
                identity = 'https://arxiv.org/abs/'+paper.get('id', '')
                papers.append({'id': stable_id('paper', identity), 'kind': 'paper', 'url': identity, 'title': title,
                               'description': description[:1800], 'published_at': paper.get('publishedAt'), 'repository': repo_from_url(paper.get('githubRepo') or ''),
                               'stars': 0, 'upvotes': paper.get('upvotes'), 'observed_at': client.observations[-1]['observed_at'], 'origins': [{'type': 'huggingface-daily-papers'}]})
            for paper in papers:
                identity = paper['id']
                if identity in found:
                    found[identity]['origins'] += paper['origins']
                else:
                    found[identity] = {**paper, 'created_at': now(), 'scan_id': scan['id'], 'evidence_status': 'source-reported'}
            # Link discovered paper implementations; limit calls independently of corpus size.
            linked = [p.get('repository') for p in papers if p.get('repository') and stable_id('repo', p['repository']) not in found][:5]
            for name in dict.fromkeys(linked):
                response = collect('paper-code:'+name, lambda n=name: client.json('https://api.github.com/repos/'+n))
                if response:
                    repo(response, {'type': 'paper-code-link', 'repository': name})
            prelim = sorted([r for r in found.values() if r['kind'] == 'repository'],
                            key=lambda r: screen(r, profile, scan['environment'])['score'], reverse=True)
            # Watchlist and search discoveries both get inspection opportunities.
            inspections = prelim[:max(1, profile['enrich_limit']-4)]
            for record in prelim:
                if any(o['type'] == 'github-search' for o in record['origins']) and record not in inspections:
                    inspections.append(record)
                if len(inspections) >= profile['enrich_limit']:
                    break
            self.store.event(scan['id'], 'inspect', f'已发现 {len(found)} 个去重线索；检查 {len(inspections)} 个仓库的 README、commit 和目录')
            def inspect(record):
                name = record['repository']
                commits = collect('commit:'+name, lambda: client.json('https://api.github.com/repos/'+name+'/commits?per_page=1'))
                if isinstance(commits, list) and commits:
                    record['commit'] = commits[0]['sha']
                    record['commit_url'] = commits[0].get('html_url')
                    record['pushed_at'] = (commits[0].get('commit', {}).get('committer') or {}).get('date') or record['pushed_at']
                ref = '?'+urlencode({'ref': record['commit']}) if record.get('commit') else ''
                readme = collect('readme:'+name, lambda: client.json('https://api.github.com/repos/'+name+'/readme'+ref))
                if readme and readme.get('content'):
                    body = base64.b64decode(readme['content']).decode(errors='replace')[:100000]
                    # Metadata/snippets only in reports; full fetched text stays in local HTTP cache.
                    record['readme_excerpt'] = re.sub(r'<[^>]+>', '', body)[:7000]
                    record['readme_blob'] = readme.get('sha')
                    record['readme_url'] = readme.get('html_url')
                    record['resources'] = resource_signals(body)
                    record['source_claims'] = [{'snippet': m.group(0)[:180], 'scope': 'source-reported; not comparable to MetaX measurement'} for m in re.finditer(r'[^\n]{0,55}\b\d+(?:\.\d+)?\s*[x×]\s*(?:speedup|faster)[^\n]{0,65}', body, re.I)][:3]
                    record['enriched'] = True
                tree = collect('contents:'+name, lambda: client.json('https://api.github.com/repos/'+name+'/contents'+ref))
                paths = [p['name'] for p in tree] if isinstance(tree, list) else []
                record['root_paths'] = paths
                record['has_tests'] = any(re.search(r'test', p, re.I) for p in paths)
                record['has_benchmark'] = any(re.search(r'bench|eval', p, re.I) for p in paths)
                return record
            with ThreadPoolExecutor(max_workers=3) as pool:
                futures = [pool.submit(inspect, record) for record in inspections]
                for future in as_completed(futures):
                    collect('inspection', future.result)
            for record in found.values():
                old = self.store.get('candidate', record['id'])
                if old:
                    for key in ['agent_proposal', 'agent_proposal_run', 'candidate_hash']:
                        if key in old:
                            record[key] = old[key]
                record.setdefault('resources', resource_signals(''))
                record['screening'] = screen(record, profile, scan['environment'])
                record['knowledge'] = self.knowledge.search(record['title']+' '+record['description'][:200], 3)
                record['first_seen_at'] = old.get('first_seen_at', old.get('created_at')) if old else record['created_at']
                if old and old.get('observed_at') != record['observed_at'] and record['kind'] == 'repository':
                    record['stars_delta_since_last_observation'] = record['stars']-old.get('stars', record['stars'])
                    record['previous_observed_at'] = old['observed_at']
                # Snapshot evidence is preserved per scan; latest view is not the only history.
                self.store.put('candidate', record)
            providers = client.observations
            errors += [{'provider': p['url'], 'error': p['error'], 'cache_fallback': True} for p in providers if p['status'] == 'stale-cache']
            successes = sum(p['status'] in ['live', 'revalidated', 'cache', 'stale-cache'] for p in providers)
            counts = {'total': len(found), 'repositories': sum(r['kind'] == 'repository' for r in found.values()),
                      'papers': sum(r['kind'] == 'paper' for r in found.values()),
                      **{key: sum(r['screening']['decision'] == key for r in found.values()) for key in ['shortlist', 'watch', 'defer']}}
            final = {**scan, 'status': 'partial' if errors and successes else 'completed' if successes else 'failed',
                     'finished_at': now(), 'counts': counts, 'providers': providers, 'errors': errors,
                     'knowledge_commit': (self.knowledge.snapshot() or {}).get('commit'),
                     'ranking_note': 'Rule-based priority from cumulative stars, freshness, evidence and constrained feasibility; not an official trending feed or MetaX speedup.'}
            report = {'scan': final, 'candidates': sorted(found.values(), key=lambda r: -r['screening']['score'])}
            (folder/'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
            self.store.put('scan', final)
            self.store.event(scan['id'], 'complete', f'检索结束：{counts["total"]} 个线索，{counts["shortlist"]} 个优先探测，{len(errors)} 个来源错误')
        except Exception as exc:
            self.store.update('scan', scan['id'], status='failed', finished_at=now(), errors=errors+[{'provider': 'controller', 'error': str(exc)[:500]}])
        finally:
            with self.lock:
                self.active = None

    def rescreen(self):
        profile = self.settings()
        for record in self.store.all('candidate'):
            self.store.update('candidate', record['id'], screening=screen(record, profile, self.environment()), rescreened_at=now())
        return self.state()

    def sync_knowledge(self):
        with self.lock:
            if self.knowledge_job and self.knowledge_job['status'] == 'running':
                raise ValueError('Macawiki 同步仍在执行')
            self.knowledge_job = {'status': 'running', 'started_at': now()}
        def work():
            try:
                snapshot = self.knowledge.sync()
                self.knowledge_job = {'status': 'completed', 'finished_at': now(), 'commit': snapshot['commit'], 'files': snapshot['file_count']}
            except Exception as exc:
                self.knowledge_job = {'status': 'failed', 'finished_at': now(), 'error': str(exc)[:350]}
        threading.Thread(target=work, daemon=True).start()
        return self.knowledge_job

    def start_scheduler(self):
        def loop():
            while not self.stop.is_set():
                settings = self.settings()
                if self.environment() is None:
                    self.stop.wait(3)
                    continue
                scans = self.store.all('scan')
                elapsed = age_days(scans[0]['created_at']) * 24 if scans else None
                if settings['enabled'] and not self.active and (elapsed is None or elapsed >= settings['interval_hours']):
                    try:
                        self.start_scan('schedule')
                    except ValueError:
                        pass
                self.stop.wait(30)
        threading.Thread(target=loop, daemon=True).start()
