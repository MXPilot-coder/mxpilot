"""Contract and orchestration regression checks; model fixtures never enter demo state."""
import ast
import json
from pathlib import Path
import queue
import tempfile
import threading
import unittest
from unittest.mock import patch

from harness.kernel_template import validate_config, validate_proposal, render_candidate, candidate_hash
from harness.laboratory import Laboratory
from harness.runner import Runner
from harness.store import Store

PROPOSAL={'config':{'num_warps':4,'rows_per_program':1},'hypothesis':'减少同一行归约的调度开销，先保持 FP32 累加语义。',
          'migration_notes':'使用当前 MetaX Triton 编译固定模板；不声称移植了整个上游项目。',
          'regression_checks':['固定三组 shape 的正确性与原始计时样本']}


class CandidateContractTests(unittest.TestCase):
    def test_finite_dsl_rejects_code_and_extra_fields(self):
        for c in [{'num_warps':4,'rows_per_program':1,'code':'import os'},
                  {'num_warps':True,'rows_per_program':1},{'num_warps':32,'rows_per_program':1},
                  {'num_warps':'4;exec(...)','rows_per_program':1}]:
            with self.assertRaises(ValueError):validate_config(c)
        validate_proposal(json.loads(json.dumps(PROPOSAL)))
        source=render_candidate(PROPOSAL['config']);ast.parse(source)
        self.assertEqual(candidate_hash(PROPOSAL['config']),candidate_hash(PROPOSAL['config']))
        self.assertNotIn('exec(',source)

    def test_evaluation_freezes_proposal_across_candidate_updates_and_retry(self):
        with tempfile.TemporaryDirectory() as tmp:
            r=Runner.__new__(Runner);r.store=Store(Path(tmp)/'test.db');r.pending=queue.Queue()
            r.lock=threading.RLock();r.cancelled=set()
            r.store.put('candidate',{'id':'c','commit':'original','agent_proposal':PROPOSAL})
            first=r.submit({'mode':'gpu_candidate','method':'rmsnorm','candidate_id':'c'})
            r.store.update('candidate','c',commit='new',agent_proposal={**PROPOSAL,'config':{'num_warps':8,'rows_per_program':8}})
            r.store.update('run',first['id'],status='failed')
            r.store.put('proposal',{'id':'p','run_id':first['id'],'hypothesis':'保持冻结的候选配置和输入契约，再复测。','status':'proposed','attempts':[]})
            retry=r.retry_proposal('p')
            self.assertEqual(retry['candidate']['commit'],'original')
            self.assertEqual(retry['agent_proposal']['config'],PROPOSAL['config'])
            with self.assertRaises(ValueError):r.submit({'mode':'gpu_candidate','method':'rmsnorm'})


class LoopTests(unittest.TestCase):
    def test_failed_model_stops_without_evaluation_and_duplicate_is_bounded(self):
        for fail in [True,False]:
            with self.subTest(fail=fail),tempfile.TemporaryDirectory() as tmp:
                store=Store(Path(tmp)/'test.db');store.put('candidate',{'id':'c','screening':{'categories':['算子优化']}})
                class FixtureRunner:
                    def __init__(self):self.store=store;self.modes=[]
                    def submit(self,data):
                        self.modes.append(data['mode']);identity=store.id('run')
                        result={'candidate_hash':'same','speedup':2,'correctness':True}
                        run={**data,'id':identity,'status':'failed' if fail else 'completed','error':'503 fixture' if fail else None,'result':result}
                        store.put('run',run);return run
                    def cancel(self,identity):pass
                runner=FixtureRunner();lab=Laboratory(runner)
                loop={'id':'l','candidate_id':'c','iterations':3,'notice':'bounded fixture','status':'running'}
                store.put('loop',loop);lab._run(loop)
                final=store.get('loop','l')
                if fail:
                    self.assertEqual(final['status'],'blocked');self.assertEqual(runner.modes,['agent_rmsnorm'])
                else:
                    self.assertEqual(final['status'],'completed')
                    self.assertEqual(runner.modes,['agent_rmsnorm','gpu_candidate','agent_rmsnorm','agent_rmsnorm'])
                    self.assertEqual(final['trials'][-1]['status'],'duplicate')
                    self.assertEqual(final['best_speedup'],2)
                with self.assertRaises(ValueError):lab.start('c',4)

if __name__=='__main__':unittest.main()
