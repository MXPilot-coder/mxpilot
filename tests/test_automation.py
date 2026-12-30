"""Isolated fixtures verify controller contracts; never presented as live model/GPU evidence."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import tarfile
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch,Mock

from harness.agent_executor import commands,AgentExecutor
from harness.automation import Automation,apply_patch_proposal,sha
from harness.store import Store
from harness.toolchain import Toolchain

ROOT=Path(__file__).resolve().parents[1]
PROPOSAL={'config':{'num_warps':4,'rows_per_program':1},'hypothesis':'Use finite controller template with FP32 accumulation.',
          'migration_notes':'Controller template only, not a complete upstream port.', 'regression_checks':['Independent correctness and paired timing.']}

def change(content='value = 2\n',path='src/op.py'):
    return {'hypothesis':'Preserve source semantics for target backend.','summary':'Fixture patch.',
            'stop_reason':'patch','files':[{'path':path,'base_sha256':sha('value = 1\n'),'content':content}],
            'regression_checks':['Run the independent numerical regression suite.']}

class PatchTests(unittest.TestCase):
    def test_patch_hashes_protected_paths_and_transactional_validation(self):
        with tempfile.TemporaryDirectory() as tmp:
            original={'src/op.py':'value = 1\n','src/two.py':'value = 1\n'}
            for path in ['../x.py','/tmp/x.py','harness/x.py','tests/x.py','.hidden/x.py','src\\x.py']:
                with self.subTest(path=path),self.assertRaises(ValueError):apply_patch_proposal(change(path=path),original,tmp)
            p=change();p['files'][0]['base_sha256']='wrong'
            with self.assertRaisesRegex(ValueError,'BASE_HASH'):apply_patch_proposal(p,original,tmp)
            p=change();p['files'].append(change('bad (', 'src/two.py')['files'][0])
            with self.assertRaises(SyntaxError):apply_patch_proposal(p,original,tmp)
            self.assertFalse((Path(tmp)/'candidate').exists())
            manifest=apply_patch_proposal(change(),original,tmp)
            self.assertEqual(manifest['status'],'patch_ready')
            self.assertEqual(manifest['files'][0]['after_sha256'],sha((Path(tmp)/'candidate/src/op.py').read_text()))
            self.assertEqual(original['src/op.py'],'value = 1\n')

    def test_no_change_and_code_never_executed(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=change();p['stop_reason']='no_change'
            with self.assertRaises(ValueError):apply_patch_proposal(p,{'src/op.py':'value = 1\n'},tmp)
            p['files']=[];self.assertEqual(apply_patch_proposal(p,{},tmp)['status'],'no_change')
            # AST parse accepts an import but does not execute it.
            result=apply_patch_proposal(change('import never_installed_fixture_module\n'),{'src/op.py':'value = 1\n'},tmp)
            self.assertEqual(result['validation'],'AST syntax only; not executed')

class ToolchainTests(unittest.TestCase):
    def test_fixed_model_and_separate_private_configuration(self):
        with tempfile.TemporaryDirectory() as tmp:
            home=Path(tmp)/'home';(home/'.codex').mkdir(parents=True);(home/'.claude').mkdir()
            (home/'.codex/auth.json').write_text('{"OPENAI_API_KEY":"fake-test-key"}')
            config='model = "other-model"\nmodel_provider="custom"\n[model_providers.custom]\nname="fixture"\nbase_url="https://example.invalid/v1"\nwire_api="responses"\n[hooks]\ncommand="must-not-import"\n'
            (home/'.codex/config.toml').write_text(config)
            (home/'.claude/settings.json').write_text(json.dumps({'env':{'ANTHROPIC_AUTH_TOKEN':'fake-test-token','ANTHROPIC_DEFAULT_OPUS_MODEL':'wrong-model'}}))
            with patch.dict(os.environ,{'HOME':str(home)},clear=True):
                tools=Toolchain(Path(tmp)/'runtime');one=Path(tmp)/'job1/attempt-1';two=Path(tmp)/'job2/attempt-1'
                env=tools.prepare('codex',one);private=Path(env['CODEX_HOME'])
                self.assertNotEqual(private,tools.session_directory('codex',two))
                self.assertNotEqual(private,tools.session_directory('claude',one))
                self.assertEqual((private/'auth.json').stat().st_mode & 0o777,0o600)
                self.assertIn('gpt-6.1',(private/'config.toml').read_text());self.assertNotIn('must-not-import',(private/'config.toml').read_text())
                self.assertEqual((home/'.codex/config.toml').read_text(),config)
                env=tools.prepare('claude',one);self.assertEqual(env['ANTHROPIC_AUTH_TOKEN'],'fake-test-token')
                self.assertNotIn('ANTHROPIC_DEFAULT_OPUS_MODEL',env)
            for provider in ['codex','claude']:
                argv=commands(provider,provider,Path(tmp),{})
                self.assertIn('gpt-6.1',argv);self.assertNotIn('--dangerously-skip-permissions',argv)
                self.assertNotIn('--fallback-model',argv)

    def test_install_native_binary_requires_integrity_and_existing_never_upgrades(self):
        binary=b'#!/bin/sh\necho fixture-only-cli\n';archive=io.BytesIO()
        with tarfile.open(fileobj=archive,mode='w:gz') as tar:
            member=tarfile.TarInfo('package/vendor/bin/codex');member.size=len(binary);tar.addfile(member,io.BytesIO(binary))
        blob=archive.getvalue();digest='sha512-'+base64.b64encode(hashlib.sha512(blob).digest()).decode()
        meta={'version':'1.2.3','optionalDependencies':{'@openai/codex-linux-x64':'npm:@openai/codex@1.2.3-linux-x64'}}
        native={'dist':{'tarball':'https://registry.npmjs.org/fixture.tgz','integrity':digest}}
        with tempfile.TemporaryDirectory() as tmp,patch('harness.toolchain.platform.system',return_value='Linux'),patch('harness.toolchain.platform.machine',return_value='x86_64'):
            tools=Toolchain(tmp)
            with patch.object(tools,'executable',return_value=None),patch.object(tools,'fetch',side_effect=[json.dumps(meta).encode(),json.dumps(native).encode(),blob]):
                receipt=tools.install('codex');self.assertEqual(receipt['binary_sha256'],hashlib.sha256(binary).hexdigest())
            with patch.object(tools,'fetch') as fetch:
                self.assertEqual(tools.install('codex')['status'],'already_installed');fetch.assert_not_called()
            native['dist']['integrity']='sha512-wrong'
            with patch.object(tools,'executable',return_value=None),patch.object(tools,'fetch',side_effect=[json.dumps(meta).encode(),json.dumps(native).encode(),blob]):
                with self.assertRaisesRegex(ValueError,'HASH_MISMATCH'):tools.install('codex')

    def test_executor_rejects_model_mismatch_and_reads_final_unterminated_line(self):
        with tempfile.TemporaryDirectory() as tmp:
            executor=AgentExecutor(Path(tmp)/'runtime');binary=Path(tmp)/'fake-cli'
            payload={'type':'result','is_error':False,'modelUsage':{'other-model':{}},'structured_output':{'acknowledged':True}}
            binary.write_text('#!/usr/bin/env python3\nimport sys\nsys.stdout.write('+repr(json.dumps(payload))+')\n');binary.chmod(0o700)
            with patch.object(executor.toolchain,'executable',return_value=str(binary)),patch.object(executor.toolchain,'auth_status',return_value='configured'),patch.object(executor.toolchain,'prepare',return_value={'PATH':os.environ['PATH']}):
                with self.assertRaisesRegex(RuntimeError,'MODEL_MISMATCH'):executor.invoke('claude','fixture',{},Path(tmp)/'output',timeout=5)
            self.assertIn('other-model',(Path(tmp)/'output/events.jsonl').read_text())

class AutomationTests(unittest.TestCase):
    def fixture(self,tmp):
        store=Store(Path(tmp)/'test.db');runner=SimpleNamespace(root=ROOT,runtime=Path(tmp),store=store,environment={'fingerprint':'fixture-env'},cancel=Mock(),integrity=lambda:{'fixture':'unchanged'})
        def submit(data,**kwargs):
            run={**data,'id':store.id('run'),'status':'completed','result':{'correctness':True,'speedup':1.2,'cases':[],'environment':{'fingerprint':'fixture-env'}}}
            store.put('run',run);return run
        runner.submit=Mock(side_effect=submit);automation=Automation(runner)
        automation.knowledge=SimpleNamespace(context=lambda *a,**kw:{'snapshot':{'commit':'fixture-wiki'},'documents':[]},lock=__import__('threading').RLock(),directory=Path(tmp)/'absent-knowledge')
        return automation,runner

    def session(self,auto,mode='rmsnorm',iterations=3):
        session={'id':auto.store.id('auto'),'status':'queued','mode':mode,'provider':'codex','model':'gpt-6.1',
            'objective':'fixture RMSNorm correctness and timing','max_iterations':iterations,'agent_timeout_seconds':20,'max_wall_seconds':100,
            'target_speedup':1.5,'candidate':{'id':'fixture','commit':'a'*40},'source_files':['src/op.py'],
            'environment_fingerprint':'fixture-env','controller_sha256':{'fixture':'unchanged'},'attempts':[],'best_run':None}
        auto.store.put('automation',session);return session

    def test_gateway_failure_stops_before_gpu_and_records_negative_experience(self):
        with tempfile.TemporaryDirectory() as tmp:
            auto,runner=self.fixture(tmp);s=self.session(auto)
            auto.executor.invoke=Mock(side_effect=RuntimeError('503 Service Unavailable fixture'))
            auto._run(s);final=auto.store.get('automation',s['id'])
            self.assertEqual(final['status'],'blocked');self.assertEqual(final['stop_reason'],'model_gateway');runner.submit.assert_not_called()
            # An environment fault is counted as an incident; it is not experience and never reaches an agent prompt.
            self.assertEqual(auto.store.all('experience'),[]);self.assertEqual(auto.experiences('RMSNorm','fixture-env'),[])
            incident=auto.store.all('incident')[0];self.assertEqual((incident['category'],incident['count'],incident['domain']),('model_gateway',1,'infrastructure'))
            # A measured outcome is still recorded as a reviewable case, with the model identity kept honest.
            s2=self.session(auto);s2['target_speedup']=1.1
            auto.executor.invoke=Mock(return_value=(json.loads(json.dumps(PROPOSAL)),{'fixture':True}));auto._run(s2)
            e=auto.experiences('RMSNorm','fixture-env')[0];self.assertEqual(e['review_status'],'recorded');self.assertTrue(e['environment_match'])
            self.assertEqual((e['kind'],e['requested_model'],e['observed_models']),('case','gpt-6.1','unknown'))
            self.assertEqual(e['claim_scope'],'runtime measured')
            with self.assertRaises(ValueError):auto.review(e['id'],'verified','fixture review')
            auto.review(e['id'],'rejected','Inapplicable fixture evidence');self.assertEqual(auto.experiences(),[])

    def test_duplicate_and_target_stop_preserve_best_independent_result(self):
        # A repeated configuration is excluded and the budget continues; the session stops only when the budget is spent.
        for target,reason,calls in [(1.5,'duplicate_candidate',3),(1.1,'target_reached_recorded',1)]:
            with self.subTest(target=target),tempfile.TemporaryDirectory() as tmp:
                auto,runner=self.fixture(tmp);s=self.session(auto);s['target_speedup']=target
                auto.executor.invoke=Mock(return_value=(json.loads(json.dumps(PROPOSAL)),{'fixture':True}))
                auto._run(s);final=auto.store.get('automation',s['id'])
                self.assertEqual(final['stop_reason'],reason);self.assertEqual(final['best_speedup'],1.2)
                self.assertEqual(auto.executor.invoke.call_count,calls);self.assertEqual(runner.submit.call_count,1)
                self.assertEqual(runner.submit.call_args.kwargs['agent_proposal']['config'],PROPOSAL['config'])

    def test_patch_repair_feedback_then_stops_for_worker(self):
        with tempfile.TemporaryDirectory() as tmp:
            auto,runner=self.fixture(tmp);s=self.session(auto,'python_patch');auto._source=Mock(return_value={'src/op.py':'value = 1\n'})
            auto.executor.invoke=Mock(side_effect=[(change('invalid ('),{}),(change(),{})])
            auto._run(s);final=auto.store.get('automation',s['id'])
            self.assertEqual(final['status'],'needs_worker');self.assertEqual(len(final['attempts']),2)
            self.assertIn('validation_error',auto.executor.invoke.call_args.args[1]);runner.submit.assert_not_called()

    def test_budget_cancellation_and_restart(self):
        with tempfile.TemporaryDirectory() as tmp:
            auto,runner=self.fixture(tmp);s=self.session(auto,iterations=1)
            auto.executor.invoke=Mock(return_value=({},{}));auto._run(s)
            self.assertEqual(auto.store.get('automation',s['id'])['status'],'budget_exhausted')
            s=self.session(auto);auto.cancel(s['id']);auto.executor.invoke.reset_mock();auto._run(s)
            self.assertEqual(auto.store.get('automation',s['id'])['status'],'cancelled');auto.executor.invoke.assert_not_called()
            s=self.session(auto);auto.store.update('automation',s['id'],current_run='child')
            Automation(runner)
            self.assertEqual(auto.store.get('automation',s['id'])['status'],'interrupted');runner.cancel.assert_called_with('child')

if __name__=='__main__':unittest.main()
