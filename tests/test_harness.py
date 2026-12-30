import contextlib
import io
import json
from pathlib import Path
import queue
import sys
import tempfile
import threading
import unittest

from harness.evaluate import cpu_smoke, lookup
from harness.runner import Runner, classify_error, redact
from harness.store import Store


class EvidenceTests(unittest.TestCase):
    def test_synthetic_token_equality_never_claims_gpu_performance(self):
        with contextlib.redirect_stdout(io.StringIO()):
            result = cpu_smoke()
        self.assertTrue(result["correctness"])
        self.assertEqual(result["tokens_checked"], 3072)
        self.assertIsNone(result["speedup"])
        self.assertEqual(result["scope"], "workflow-only")
        self.assertFalse(result["reviewed"])
        self.assertTrue(all(c["matches"] for c in result["checks"]))

    def test_lookup_never_reads_unavailable_future(self):
        self.assertEqual(lookup([1,2,3,1,2], n=2), [3,1,2])
        self.assertEqual(lookup([1,2,3]), [])
        self.assertEqual(lookup([]), [])

    def test_gateway_failure_has_actionable_stable_model_hypothesis(self):
        category, _, hypothesis = classify_error("503 Service Unavailable 全部渠道不可提供当前模型")
        self.assertEqual(category, "model_gateway")
        self.assertIn("gpt-6.1", hypothesis)

    def test_no_cpu_fallback_hardware_failure(self):
        self.assertEqual(classify_error("METAX_UNAVAILABLE")[0], "hardware")

    def test_redact_model_credentials_and_gateway(self):
        result = redact("sk-example-0123456789 Authorization: Bearer abcdefgh https://private.example/v1/responses")
        self.assertNotIn("0123456789", result)
        self.assertNotIn("abcdefgh", result)
        self.assertNotIn("private.example", result)


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = Store(Path(self.tmp.name)/"test.db")

    def tearDown(self):
        self.tmp.cleanup()

    def test_durable_roundtrip(self):
        self.store.put("run", {"id": "one", "status": "queued", "created_at": "2026-01-01"})
        self.store.update("run", "one", status="completed", result={"speedup": None})
        reopened = Store(self.store.path)
        self.assertEqual(reopened.get("run", "one")["result"], {"speedup": None})

    def test_concurrent_events_preserve_all_samples(self):
        threads=[threading.Thread(target=lambda: [self.store.event("one", "timing", str(i)) for i in range(10)]) for _ in range(5)]
        for t in threads: t.start()
        for t in threads: t.join()
        events=self.store.events("one")
        self.assertEqual(len(events),50)
        self.assertEqual(len({e["seq"] for e in events}),50)


class ControllerContractTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.runner=Runner.__new__(Runner)
        self.runner.store=Store(Path(self.tmp.name)/"store.db")
        self.runner.pending=queue.Queue()
        self.runner.cancelled=set()
        self.runner.lock=threading.RLock()

    def tearDown(self):self.tmp.cleanup()

    def test_revision_preserves_original_evidence(self):
        proposal={"id":"rsi-one","run_id":"one","hypothesis":"先确认当前接口是否存在，再复测。","evidence":"503 original","attempts":[],"status":"proposed"}
        self.runner.store.put("proposal",proposal)
        updated=self.runner.revise_proposal("rsi-one","先核查模型网关是否恢复 gpt-6.1，再用相同任务复测。")
        self.assertEqual(updated["evidence"],"503 original")
        self.assertEqual(updated["revisions"][0]["previous"],proposal["hypothesis"])

    def test_retry_keeps_model_and_carries_revision_context(self):
        original=self.runner.submit({"mode":"codex","method":"eagle3","title":"port","objective":"original objective"})
        self.runner.store.put("proposal",{"id":"rsi-one","run_id":original["id"],"hypothesis":"先恢复指定的模型渠道，再执行相同任务。","attempts":[],"status":"proposed"})
        retry=self.runner.retry_proposal("rsi-one")
        self.assertEqual(retry["model"],"gpt-6.1")
        self.assertEqual(retry["objective"],original["objective"])
        self.assertEqual(retry["parent_id"],original["id"])
        self.assertIn("恢复",retry["repair_context"])
        with self.assertRaises(ValueError):self.runner.retry_proposal("rsi-one")

    def test_retry_has_finite_budget(self):
        self.runner.store.put("proposal",{"id":"rsi-budget","status":"proposed","attempts":["a","b","c"]})
        with self.assertRaises(ValueError):self.runner.retry_proposal("rsi-budget")

    def test_cancelled_retry_reopens_proposal_without_erasing_attempt(self):
        original=self.runner.submit({"mode":"cpu_smoke","method":"ngram"})
        self.runner.store.put("proposal",{"id":"rsi-cancel","run_id":original["id"],"hypothesis":"保持任务契约，先运行一次最小回归验证。","attempts":[],"status":"proposed"})
        retry=self.runner.retry_proposal("rsi-cancel")
        self.runner.cancel(retry["id"])
        proposal=self.runner.store.get("proposal","rsi-cancel")
        self.assertEqual(proposal["status"],"proposed")
        self.assertEqual(proposal["attempts"],[retry["id"]])

    def test_concurrent_retry_requests_create_only_one_attempt(self):
        original=self.runner.submit({"mode":"cpu_smoke","method":"ngram"})
        self.runner.store.put("proposal",{"id":"rsi-race","run_id":original["id"],"hypothesis":"保持任务契约，先运行一次最小回归验证。","attempts":[],"status":"proposed"})
        outcomes=[]
        def retry():
            try:outcomes.append(self.runner.retry_proposal("rsi-race")["id"])
            except ValueError:outcomes.append(None)
        threads=[threading.Thread(target=retry) for _ in range(6)]
        for thread in threads:thread.start()
        for thread in threads:thread.join()
        self.assertEqual(sum(item is not None for item in outcomes),1)
        self.assertEqual(len(self.runner.store.get("proposal","rsi-race")["attempts"]),1)

    def test_timeout_stops_real_subprocess(self):
        folder=Path(self.tmp.name)/"process";folder.mkdir()
        rc,_,stopped=self.runner.run_process([sys.executable,"-c","import time; time.sleep(20)"],folder,
                                           {"id":"timeout-test","budget_seconds":.2},folder)
        self.assertEqual(stopped,"timeout")
        self.assertNotEqual(rc,0)


if __name__ == "__main__":
    unittest.main()
