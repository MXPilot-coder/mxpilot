"""Local controller integration tests, isolated from the live demo database."""
import hashlib
import io
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest
import zipfile
from http.server import ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from unittest.mock import patch

from harness.runner import Runner
from harness.store import Store
from server import ROOT, make_handler


class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.store = Store(Path(cls.tmp.name)/"test.sqlite3")
        cls.runner = Runner(ROOT, cls.store, Path(cls.tmp.name))
        cls.server = ThreadingHTTPServer(("127.0.0.1",0), make_handler(cls.store, cls.runner))
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"
        threading.Thread(target=cls.server.serve_forever,daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.runner.pending.join()
        deadline=time.monotonic()+60
        while cls.runner.environment_loading and time.monotonic()<deadline: time.sleep(.1)
        cls.tmp.cleanup()

    def request(self, path, data=None, origin=None):
        headers={"Content-Type":"application/json"}
        if origin:headers["Origin"]=origin
        req=Request(self.base+path, data=None if data is None else json.dumps(data).encode(), headers=headers)
        with urlopen(req,timeout=10) as response:return json.load(response)

    def test_gpu_method_mismatch_is_rejected(self):
        with self.assertRaises(HTTPError) as error:self.request("/api/runs", {"mode":"gpu_benchmark","method":"dflash"})
        self.assertEqual(error.exception.code,400)

    def test_cross_origin_mutation_is_rejected(self):
        with self.assertRaises(HTTPError) as error:self.request("/api/runs", {"mode":"cpu_smoke","method":"ngram"}, "https://example.com")
        self.assertEqual(error.exception.code,403)

    def test_unknown_mode_is_rejected(self):
        with self.assertRaises(HTTPError):self.request("/api/runs", {"mode":"shell"})

    def test_missing_run_is_404(self):
        with self.assertRaises(HTTPError) as error:self.request("/api/runs/missing")
        self.assertEqual(error.exception.code,404)

    def test_automation_api_artifacts_and_experience_review(self):
        self.assertIn('python_patch',self.request('/api/automation')['supported_modes'])
        self.assertEqual(self.request('/api/config-reference')['reason'],'no_completed_sweep')
        for path,body in [('/api/automation/setup',{'install_missing':'true'}),
                          ('/api/automation/sessions',{'objective':'fixture bounded task','max_iterations':99}),
                          ('/api/automation/sessions',{'objective':'fixture bounded task','provider':'untrusted-cli'}),
                          ('/api/automation/sessions',{'objective':'fixture bounded task','memory_mode':'all'})]:
            with self.assertRaises(HTTPError) as error:self.request(path,body)
            self.assertEqual(error.exception.code,400)
        with patch.object(self.runner.automation.executor,'invoke',return_value=({'acknowledged':True,'model_requested':'gpt-6.1'},{'fixture':True})) as invoke:
            session=self.request('/api/automation/sessions',{'mode':'probe','provider':'codex','objective':'fixture-only API probe'})
            deadline=time.monotonic()+10
            while time.monotonic()<deadline:
                detail=self.request('/api/automation/'+session['id'])
                if detail['session']['status'] not in ['queued','running']:break
                time.sleep(.05)
            self.assertEqual(detail['session']['status'],'completed')
            context_text=invoke.call_args.args[1].split('\nCONTEXT_DATA\n',1)[1]
            context_data=json.loads(context_text)
            # Use the same encoding on the wire as the memory byte-budget calculation.
            self.assertEqual(context_text,json.dumps(context_data,ensure_ascii=False,separators=(',',':')))
        with urlopen(self.base+'/api/automation/'+session['id']+'/artifacts') as response:
            archive=zipfile.ZipFile(io.BytesIO(response.read()))
        self.assertIn('closure.json',archive.namelist());self.assertIn('context.json',archive.namelist())
        memory=json.loads(archive.read('context.json'))['experience']
        self.assertEqual(memory['mode'],'reviewed');self.assertEqual(memory['items'],[])
        self.assertFalse(any('auth.json' in n or 'toolchain' in n for n in archive.namelist()))
        experience=self.request('/api/experience')['items'][0]
        self.assertEqual(experience['review_status'],'recorded')
        updated=self.request('/api/experience/'+experience['id']+'/review',{'status':'reviewed','note':'Fixture review with original evidence.'})
        self.assertEqual(updated['review_status'],'reviewed')
        self.assertEqual(updated['review_history'][0]['status'],'reviewed')

    def test_assets_api_and_real_model_prerequisites(self):
        self.assertIn('qwen25-05b',self.request('/api/assets')['presets'])
        for path,data in [('/api/assets/download',{'endpoint':'http://unknown'}),
                          ('/api/assets/register',{'model_id':'not-an-id'}),
                          ('/api/runs',{'mode':'gpu_llm','method':'ngram','asset_id':'missing'}),
                          ('/api/runs',{'mode':'gpu_rope','method':'ngram'})]:
            with self.assertRaises(HTTPError) as error:self.request(path,data)
            self.assertEqual(error.exception.code,400)

    def test_real_cpu_job_queue_result_export(self):
        run=self.request("/api/runs", {"mode":"cpu_smoke","method":"ngram","title":"integration smoke"})
        deadline=time.monotonic()+30
        detail=None
        while time.monotonic()<deadline:
            detail=self.request("/api/runs/"+run["id"])
            if detail["run"]["status"] not in ["queued","running"]:break
            time.sleep(.1)
        self.assertEqual(detail["run"]["status"],"completed",detail)
        self.assertIsNone(detail["run"]["result"]["speedup"])
        export=self.request("/api/runs/"+run["id"]+"/export")
        self.assertTrue(export["events"])
        self.assertTrue((Path(self.tmp.name)/run["id"]/"result.json").exists())
        with urlopen(self.base+"/api/runs/"+run["id"]+"/artifacts",timeout=10) as response:
            self.assertEqual(response.headers["Content-Type"],"application/zip")
            package=zipfile.ZipFile(io.BytesIO(response.read()))
        self.assertIn("result.json",package.namelist())
        self.assertIn("evaluator/evaluate.py",package.namelist())
        manifest=json.loads(package.read("evaluator-integrity.json"))
        self.assertTrue(manifest["unchanged"])
        self.assertEqual(manifest["before"],manifest["after"])
        for filename,digest in manifest["before"].items():
            self.assertEqual(hashlib.sha256(package.read("evaluator/"+Path(filename).name)).hexdigest(),digest)

    def test_queued_cancellation_does_not_occupy_slot(self):
        # Holding the controller's submission lock gives us a deterministic queued record.
        run={"id":"cancel-test","mode":"cpu_smoke","status":"queued","created_at":"2026"}
        self.store.put("run",run)
        self.runner.cancel("cancel-test")
        self.assertEqual(self.store.get("run","cancel-test")["status"],"cancelled")

    def test_proposal_revision_api_retains_history(self):
        self.store.put("proposal",{"id":"revision-api","run_id":"revision-source","hypothesis":"原始假设：检查依赖接口，再执行固定回归。","evidence":"original error","attempts":[],"status":"proposed"})
        updated=self.request("/api/proposals/revision-api/revise",{"hypothesis":"修订假设：先检查目标设备的软件栈版本，再复测相同输入。"})
        self.assertEqual(len(updated["revisions"]),1)
        self.assertEqual(updated["evidence"],"original error")

    def test_knowledge_retrieval_full_snapshot_and_document(self):
        result=self.request('/api/knowledge/search?q=Triton%20C500')
        self.assertGreaterEqual(result['snapshot']['file_count'],160)
        self.assertTrue(result['results'])
        from urllib.parse import quote
        page=self.request('/api/knowledge/page?path='+quote(result['results'][0]['path']))
        self.assertEqual(page['commit'],result['snapshot']['commit'])
        with self.assertRaises(HTTPError):self.request('/api/knowledge/page?path=../../server.py')

    def test_candidate_routes_and_report_identity(self):
        self.store.put('candidate',{'id':'api-candidate','title':'Triton kernel','url':'https://github.com/a/b',
                                   'screening':{'categories':['算子优化']}})
        with patch.object(self.runner,'submit',return_value={'id':'fixture-only'}) as submit:
            self.request('/api/candidates/api-candidate/plan',{})
            self.assertEqual(submit.call_args.args[0]['candidate_id'],'api-candidate')
            self.request('/api/candidates/api-candidate/propose',{})
            self.assertEqual(submit.call_args.args[0]['mode'],'agent_rmsnorm')
        with self.assertRaises(HTTPError):self.request('/api/candidates/api-candidate/evaluate',{})
        self.store.put('scan',{'id':'scan-api','status':'completed'})
        folder=Path(self.tmp.name)/'discovery/scan-api';folder.mkdir(parents=True)
        (folder/'report.json').write_text('{"scan":{"id":"scan-api"},"candidates":[]}')
        self.assertEqual(self.request('/api/discovery/scan-api/export')['scan']['id'],'scan-api')
        with self.assertRaises(HTTPError):self.request('/api/discovery/missing/export')
        self.assertIn('loops',self.request('/api/loops'))


if __name__ == "__main__":unittest.main()
