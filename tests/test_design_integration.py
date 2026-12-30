"""Evidence reuse contracts. Fixtures never enter the live database or call a model."""
import json
import unittest
import tempfile
import queue
import threading
from pathlib import Path
from types import SimpleNamespace

from harness.memory import encoded, prompt_memory
from harness.config_reference import CONTRACT_FILES, reference
from harness.kernel_template import candidate_hash
from harness.sweep import all_configs
from server import learning_view
from harness.runner import Runner
from harness.store import Store
from harness.failures import Conflict


class MemoryTests(unittest.TestCase):
    def record(self, id='r', **extra):
        return {'id': id, 'mode': 'rmsnorm', 'objective': 'RMSNorm improvement', 'kind': 'case',
                'environment_fingerprint': 'env', 'review_status': 'reviewed', 'review_note': 'Independent samples reviewed',
                'evidence': {'best_run': 'run-' + id, 'best_speedup': 1.1, 'attempts': [{'raw_log': 'x' * 200000}]}, **extra}

    def test_only_reviewed_matching_findings_enter_prompt(self):
        records = [self.record('ok'), self.record('unreviewed', review_status='recorded'),
                   self.record('rejected', review_status='rejected'), self.record('other-env', environment_fingerprint='other'),
                   self.record('infra', stop_reason='model_gateway'), self.record('probe', mode='probe')]
        data = prompt_memory(records, 'RMSNorm', 'env')
        self.assertEqual([i['id'] for i in data['items']], ['ok'])
        self.assertNotIn('raw_log', json.dumps(data))
        self.assertEqual(len(data['items'][0]['record_sha256']), 64)
        self.assertEqual(prompt_memory(records, 'RMSNorm', 'env', 'off')['items'], [])
        self.assertEqual(prompt_memory(records, 'RMSNorm', None)['items'], [])

    def test_utf8_byte_budget_and_review_provenance(self):
        records = [self.record(str(i), objective='RMSNorm 中文记录' * 1000, review_note='已审阅证据' * 1000) for i in range(10)]
        result = prompt_memory(records, 'RMSNorm', 'env', budget=3200)
        self.assertLessEqual(len(encoded(result)), 3200)
        self.assertGreater(len(result['items']), 0)
        digest = result['items'][0]['record_sha256']
        records[0]['reviewed_at'] = 'new-review'
        self.assertNotEqual(prompt_memory(records, 'RMSNorm', 'env', budget=3200)['items'][0]['record_sha256'], digest)
        with self.assertRaises(ValueError):prompt_memory(records, '', 'env', 'all')


class ReferenceTests(unittest.TestCase):
    def fixture(self, repeats=3, rounds=2):
        hashes = {p: 'frozen-' + p for p in CONTRACT_FILES}
        sweep = {'id': 'fixture', 'status': 'completed', 'adapter': 'rmsnorm-dsl-v1', 'environment_fingerprint': 'env',
                 'controller_sha256': hashes, 'runs': []}
        records = {}
        for rnd in range(rounds):
            for rep in range(repeats):
                for i, config in enumerate(all_configs()):
                    id = f'{rnd}-{rep}-{i}'
                    sweep['runs'].append({'run_id': id, 'config': config, 'round': rnd + 1, 'repeat': rep + 1, 'candidate_hash': candidate_hash(config)})
                    ms = (.5 if i < 2 else 1 + i * .08) * (1 + .005 * rep)
                    run = {'id': id, 'status': 'completed', 'result': {'environment': {'fingerprint': 'env'}, 'correctness': True,
                           'cases': [{'candidate_median_ms': ms, 'baseline_median_ms': ms * 2}], 'speedup': 2}}
                    if config == {'num_warps': 1, 'rows_per_program': 8}:
                        run.update(status='failed', result=None, error='Triton Error [MACA]: fixture limit')
                    records[id] = run
        return sweep, records, hashes

    def test_matched_table_advisory_retains_all_failures_and_no_unique_champion(self):
        sweep, records, hashes = self.fixture()
        r = reference(sweep, records, 'env', hashes)
        self.assertTrue(r['usable']);self.assertEqual(r['decision'], 'table_lookup')
        self.assertEqual(r['failed'], 6);self.assertEqual(len(r['recommended']), 2)
        self.assertEqual(r['avoid'][0]['key'], 'w1r8');self.assertIn('not proven', r['failure_rule'])
        self.assertIn('not verified', r['scope'])

    def test_wrong_environment_contract_missing_evidence_and_templates_disable_lookup(self):
        sweep, records, hashes = self.fixture()
        self.assertEqual(reference(sweep, records, 'different', hashes)['reason'], 'environment_mismatch')
        self.assertEqual(reference(sweep, records, 'env', {})['reason'], 'evaluation_contract_changed')
        self.assertEqual(reference(sweep, {}, 'env', hashes)['reason'], 'evidence_missing')
        sweep['runs'][0]['candidate_hash'] = 'tampered'
        self.assertEqual(reference(sweep, records, 'env', hashes)['reason'], 'candidate_template_changed')

    def test_old_one_sample_analysis_is_replayed_without_mutating_source(self):
        sweep, records, hashes = self.fixture(1, 1)
        sweep['analysis'] = {'decision': 'no_separation'}
        r = reference(sweep, records, 'env', hashes)
        self.assertFalse(r['usable']);self.assertEqual(r['decision'], 'insufficient_data')
        self.assertEqual(sweep['analysis']['decision'], 'no_separation')

    def test_learning_page_shows_active_sweep_instead_of_stale_completed_one(self):
        rows = [{'id': 'old', 'status': 'completed', 'analysis': {}}, {'id': 'active', 'status': 'running'}]
        store = SimpleNamespace(all=lambda kind: rows if kind == 'sweep' else [])
        result = learning_view(store, SimpleNamespace(active='active'), SimpleNamespace(state=lambda model: {}))
        self.assertEqual(result['sweep']['latest']['id'], 'active')

    def test_sweep_exclusivity_cannot_be_bypassed_by_public_body(self):
        with tempfile.TemporaryDirectory() as tmp:
            r = Runner.__new__(Runner)
            r.store, r.lock = Store(Path(tmp)/'test.db'), threading.RLock()
            r.pending, r.pending_agent = queue.Queue(), queue.Queue()
            r.sweeps = SimpleNamespace(active='busy')
            for data in [{'mode':'cpu_smoke','method':'ngram'}, {'mode':'cpu_smoke','method':'ngram','sweep_id':'busy'}]:
                with self.assertRaises(Conflict) as error:r.submit(data)
                self.assertEqual(error.exception.code,'sweep_active')
            self.assertEqual(r.store.all('run'),[])
            r.submit({'mode':'codex','method':'research','objective':'fixture probe; never executed'})
            self.assertEqual(r.pending_agent.qsize(),1);self.assertTrue(r.pending.empty())


if __name__ == '__main__':unittest.main()
