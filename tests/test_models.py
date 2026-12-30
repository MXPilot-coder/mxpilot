"""Model provenance, metrics, frozen contracts and bounded patch evidence."""
import json
from pathlib import Path
import queue
import tempfile
import threading
import unittest

from harness.assets import Assets, inspect_directory, verify_asset
from harness.llm_benchmark import streaming_metrics, validate_profile
from harness.patches import build_manifest
from harness.rope import reference, validate_rope_config
from harness.runner import Runner
from harness.store import Store


class ModelTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name)
        self.model=self.root/'model';self.model.mkdir()
        (self.model/'config.json').write_text('{"model_type":"fixture"}')
        (self.model/'tokenizer.json').write_text('{"fixture":true}')
        (self.model/'model.safetensors').write_bytes(b'hash contract fixture; not loadable model weights')
    def tearDown(self):self.temp.cleanup()

    def test_hash_tampering_and_missing_shard_rejected(self):
        asset=inspect_directory(self.model);verify_asset(asset)
        (self.model/'tokenizer.json').write_text('{"changed":true}')
        with self.assertRaisesRegex(ValueError,'ASSET_HASH_MISMATCH'):verify_asset(asset)
        (self.model/'model.safetensors.index.json').write_text('{"weight_map":{"layer":"missing.safetensors"}}')
        with self.assertRaisesRegex(ValueError,'missing model weight shards'):inspect_directory(self.model)

    def test_symlink_never_becomes_weight_asset(self):
        (self.model/'model.safetensors').unlink()
        external=self.root/'outside';external.write_bytes(b'fixture')
        (self.model/'model.safetensors').symlink_to(external)
        with self.assertRaises(ValueError):inspect_directory(self.model)

    def test_stream_chunk_metrics_count_time_to_delivery(self):
        m=streaming_metrics([{'elapsed_ms':10,'tokens':1},{'elapsed_ms':30,'tokens':3}],40,4)
        self.assertEqual(m['ttft_ms'],10);self.assertAlmostEqual(m['tpot_ms'],20/3)
        self.assertEqual(m['output_tokens_per_second'],100)
        with self.assertRaises(ValueError):streaming_metrics([],0,0)
        for value in [{'repeats':1},{'batch_size':8},{'attention':'sdpa'},{'max_new_tokens':float('nan')},{'unknown':1}]:
            with self.assertRaises(ValueError):validate_profile(value)

    def test_retry_freezes_asset_prompt_suite_and_profile(self):
        r=Runner.__new__(Runner);r.store=Store(self.root/'test.db');r.pending=queue.Queue();r.lock=threading.RLock();r.cancelled=set()
        asset={'id':'asset-test','status':'ready','model_id':'fixture/model','license':'MIT',**inspect_directory(self.model)}
        r.store.put('asset',asset)
        with self.assertRaises(ValueError):r.submit({'mode':'gpu_llm','method':'ngram'})
        first=r.submit({'mode':'gpu_llm','method':'ngram','asset_id':'asset-test','llm_profile':{'max_new_tokens':16}})
        r.store.update('asset','asset-test',manifest_sha256='different',revision='changed')
        r.store.update('run',first['id'],status='failed')
        r.store.put('proposal',{'id':'p','run_id':first['id'],'hypothesis':'保留相同权重、输入和配置进行复测，不改变原始证据。','status':'proposed','attempts':[]})
        retry=r.retry_proposal('p')
        for key in ['asset','llm_profile','prompt_suite','prompt_suite_sha256']:
            self.assertEqual(first[key],retry[key])
        self.assertEqual(retry['llm_profile']['max_new_tokens'],16)

    def test_download_rejects_unconfigured_endpoint(self):
        manager=Assets(self.root,Store(self.root/'assets.db'))
        with self.assertRaises(ValueError):manager.download(endpoint='http://arbitrary-host')
        with self.assertRaises(ValueError):manager.register({'model_id':'a/b','revision':'main','local_path':str(self.model),'dtype':'int4'})


class PatchTests(unittest.TestCase):
    def test_candidate_diff_ties_to_controller_and_upstream(self):
        run={'id':'one','parent_id':'parent','candidate':{'repository':'owner/repo','commit':'abc'}}
        m=build_manifest(run,'test-dsl','before\n','after\n',{'finite':1},{'harness/evaluate.py':'fixed'})
        self.assertIn('-before',m['files'][0]['diff']);self.assertIn('+after',m['files'][0]['diff'])
        self.assertEqual(m['source_commit'],'abc');self.assertEqual(m['parent_trial'],'parent')
        self.assertEqual(m['evaluator_sha256']['harness/evaluate.py'],'fixed')
        self.assertNotEqual(m['files'][0]['before_sha256'],m['files'][0]['after_sha256'])

    def test_rope_reference_split_half_semantics_and_config(self):
        import torch
        q=torch.tensor([[[[1.,2.,3.,4.]]]],dtype=torch.float16)
        c=torch.tensor([[[0.,0.]]]);s=torch.tensor([[[1.,1.]]])
        self.assertEqual(reference(q,c,s).flatten().tolist(),[-3.,-4.,1.,2.])
        self.assertEqual(validate_rope_config(None),{'block':256,'num_warps':4})
        with self.assertRaises(ValueError):validate_rope_config({'block':256,'num_warps':16})

if __name__=='__main__':unittest.main()
