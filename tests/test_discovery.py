"""Evidence and budget boundaries for public discovery; no live network needed."""
import base64
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import URLError

from harness.discovery import Discovery, DEFAULTS, resource_signals, screen, stable_id, repo_from_url
from harness.knowledge import Knowledge
from harness.research_http import PublicHTTP
from harness.store import Store

ROOT = Path(__file__).resolve().parents[1]


class ScreeningTests(unittest.TestCase):
    def candidate(self, **kwargs):
        return dict(kind='repository', title='Triton inference kernel', stars=1000, license='MIT',
                    pushed_at='2026-11-14T00:00:00Z', **kwargs)

    def test_budget_is_capped_by_actual_visible_device(self):
        c=self.candidate(resources=resource_signals('Requires 2 GPUs\nRequires 40 GiB VRAM'))
        result=screen(c, {**DEFAULTS,'max_cards':8,'vram_gib':80},
                      {'devices':[{'memory_gib':15.25}],'fingerprint':'test'})
        self.assertEqual(result['decision'],'defer')
        self.assertEqual(len(result['gates']),2)
        self.assertEqual(result['budget']['cards'],1)
        self.assertEqual(result['budget']['vram_gib_per_card'],15.25)

    def test_unknown_is_not_small_gpu_compatibility(self):
        s=screen(self.candidate(), DEFAULTS)
        self.assertEqual(s['decision'],'shortlist')
        self.assertEqual(s['status'],'not_run')
        self.assertIn('最小卡数未确认',s['unknowns'])
        self.assertEqual(s['confidence'],'rule-inferred')
        self.assertEqual(s['score'],sum(s['components'].values()))

    def test_training_negation_and_cpu_memory_are_not_gpu_requirements(self):
        for text in ['Training requires 8 GPUs', 'Does not require 8 GPUs', 'Requires 64 GB memory',
                     'Requires 128 GB CPU memory', 'Works without requiring 8 GPUs']:
            r=resource_signals(text)
            self.assertIsNone(r['declared_min_cards'],text)
            self.assertIsNone(r['declared_min_vram_gib'],text)
        r=resource_signals('Inference requires 1 GPU\nMinimum 16 GB of GPU memory')
        self.assertEqual(r['declared_min_cards'],1)
        self.assertEqual(r['declared_min_vram_gib'],16)

    def test_unknown_license_and_archived_have_gates(self):
        c=self.candidate(archived=True);c['license']=None
        s=screen(c,DEFAULTS)
        self.assertEqual(s['decision'],'defer')
        self.assertEqual(len(s['gates']),2)

    def test_id_case_dedup_and_repository_links(self):
        self.assertEqual(stable_id('repo','MetaX-MACA/X'),stable_id('repo','metax-maca/x'))
        self.assertEqual(repo_from_url('https://github.com/a/b.git/tree/main'),'a/b')
        self.assertIsNone(repo_from_url('https://example.com/a/b'))


class KnowledgeTests(unittest.TestCase):
    def test_complete_snapshot_matches_every_tracked_file(self):
        k=Knowledge(ROOT);s=k.snapshot()
        self.assertTrue(s['complete'])
        self.assertEqual(s['file_count'],len(s['files']))
        self.assertGreaterEqual(s['file_count'],160)
        for filename in s['files']:
            self.assertEqual(hashlib.sha256((k.directory/filename).read_bytes()).hexdigest(),s['sha256'][filename],filename)
        self.assertTrue((k.directory/'LICENSE').exists())

    def test_search_provenance_and_bounded_context(self):
        k=Knowledge(ROOT)
        for query in ['Triton C500 性能基线','显存 内存 mcprofiler','flash_attn']:
            hits=k.search(query,5)
            self.assertTrue(hits,query)
            for hit in hits:
                self.assertEqual(hit['commit'],k.snapshot()['commit'])
                self.assertIsNotNone(k.page(hit['path']))
        context=k.context('Triton C500',budget=2000)
        self.assertLessEqual(sum(len(d['excerpt']) for d in context['documents']),2000)

    def test_path_traversal_and_pickle_never_read(self):
        k=Knowledge(ROOT)
        with self.assertRaises(ValueError):k.page('../../server.py')
        self.assertFalse(any(d['path'].endswith('.pickle') for d in k.documents()))


class HTTPTests(unittest.TestCase):
    def test_cache_fallback_keeps_original_observation(self):
        with tempfile.TemporaryDirectory() as tmp:
            url='https://api.github.com/repos/example/example'
            key=hashlib.sha256(url.encode()).hexdigest()
            saved={'body':'{"test":true}','observed_at':'2020-01-01','saved_epoch':0,'etag':'test'}
            (Path(tmp)/(key+'.json')).write_text(json.dumps(saved))
            client=PublicHTTP(tmp)
            with patch('harness.research_http.urlopen',side_effect=URLError('offline')):
                self.assertTrue(client.json(url)['test'])
            self.assertEqual(client.observations[0]['status'],'stale-cache')
            self.assertEqual(client.observations[0]['observed_at'],'2020-01-01')
            with self.assertRaises(ValueError):client.get('https://example.com/unconfigured')


class ScanTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.runtime=Path(self.tmp.name)
        self.store=Store(self.runtime/'test.db');self.discovery=Discovery(ROOT,self.store,self.runtime)
    def tearDown(self):self.tmp.cleanup()

    def test_settings_reject_nan_infinity_and_fractional_cards(self):
        for data in [{'vram_gib':float('nan')},{'interval_hours':float('inf')},{'max_cards':1.5},{'enabled':'yes'}]:
            with self.assertRaises(ValueError):self.discovery.configure(data)

    def test_scan_dedup_commit_pinning_partial_and_immutable_report(self):
        calls=[]
        class FixtureHTTP:
            def __init__(self,*args):self.observations=[]
            def get(self,url,**kwargs):
                calls.append(url);self.observations.append({'url':url,'status':'live','observed_at':'2026-11-14'})
                return '<feed xmlns="http://www.w3.org/2005/Atom"/>'
            def json(self,url):
                self.get(url)
                item={'full_name':'example/triton-kernel','html_url':'https://github.com/example/triton-kernel',
                      'description':'inference kernel','stargazers_count':100,'license':{'spdx_id':'MIT'}}
                if 'search/repositories?' in url:return {'items':[item]}
                if '/daily_papers?' in url:raise RuntimeError('fixture source unavailable')
                if '/commits?' in url:return [{'sha':'a'*40}]
                if '/readme?' in url:return {'sha':'blob','content':base64.b64encode(b'Inference requires 1 GPU').decode()}
                if '/contents?' in url:return [{'name':'tests'},{'name':'benchmarks'}]
                return item
        scan={'id':'scan-fixture','created_at':'2026-11-14','status':'running','profile':DEFAULTS,
              'environment':None,'trigger':'test','errors':[]}
        self.store.put('scan',scan)
        with patch('harness.discovery.PublicHTTP',FixtureHTTP):self.discovery._run(scan)
        report_path=self.runtime/'discovery/scan-fixture/report.json';before=report_path.read_bytes()
        report=json.loads(before)
        self.assertEqual(report['scan']['status'],'partial')
        self.assertEqual(report['scan']['counts']['total'],1)
        self.assertGreater(len(report['candidates'][0]['origins']),6)
        self.assertEqual(report['candidates'][0]['commit'],'a'*40)
        self.assertTrue(any('/readme?ref='+'a'*40 in c for c in calls))
        self.assertTrue(any('/contents?ref='+'a'*40 in c for c in calls))
        self.discovery.configure({'minimum_score':100});self.discovery.rescreen()
        self.assertEqual(report_path.read_bytes(),before)

if __name__=='__main__':unittest.main()
