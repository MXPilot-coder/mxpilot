"""Failure classification, model health, telemetry, sweep analysis, and the HTTP transport contract."""
import gzip
import http.client
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest
from http.server import ThreadingHTTPServer

from harness import sweep, telemetry
from harness.failures import (ApiError, ModelHealth, classify_error, domain_of, is_gateway_failure, migrate, record_incident,
                              session_failure_reason)
from harness.runner import Runner
from harness.store import Store
from server import ROOT, learning_view, make_handler, slim_run

TOKEN = "t" * 32
GATEWAY_TEXT = 'unexpected status 503 Service Unavailable: 全部渠道不可提供当前模型, url: [configured model gateway] cf-ray: abc123'


class ClassifierTests(unittest.TestCase):
    def test_numbers_containing_503_are_not_gateway_faults(self):
        for text in ["CORRECTNESS_FAILED: RMSNorm (1, 17), max_abs_error=0.05031", "took 5030 ms", "seed 1503 failed", "0.503"]:
            with self.subTest(text=text):
                self.assertFalse(is_gateway_failure(text))
        self.assertEqual(classify_error("CORRECTNESS_FAILED: max_abs_error=0.05031")[0], "correctness")

    def test_real_gateway_signals_and_precedence(self):
        for text in [GATEWAY_TEXT, '{"type":"api_retry","error_status":503}', "HTTP/1.1 503 Service Unavailable", "全部渠道不可提供当前模型"]:
            with self.subTest(text=text):
                self.assertEqual(classify_error(text)[0], "model_gateway")
        # A correctness verdict must win over a stray gateway word in the same log.
        self.assertEqual(classify_error("503 Service Unavailable\nCORRECTNESS_FAILED: x")[0], "correctness")
        self.assertEqual(classify_error("EVALUATOR_INTEGRITY_FAILED: evaluator changed during task")[0], "evaluator_integrity")
        self.assertEqual(domain_of("evaluator_integrity"), "infrastructure")
        self.assertEqual(domain_of("correctness"), "finding")
        self.assertEqual(session_failure_reason(GATEWAY_TEXT), "model_gateway")
        self.assertEqual(session_failure_reason("TIMEOUT: waited"), "agent_timeout")

    def test_gateway_hypothesis_does_not_presume_a_transient_outage(self):
        hypothesis = classify_error(GATEWAY_TEXT)[2]
        self.assertIn("gpt-6.1", hypothesis)
        self.assertNotIn("恢复网关可用渠道后", hypothesis)


class HealthAndIncidentTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = Store(Path(self.tmp.name) / "t.db")

    def tearDown(self):
        self.tmp.cleanup()

    def test_blocks_after_consecutive_gateway_rejections_and_recovers_on_any_answer(self):
        health = ModelHealth(self.store)
        for i in range(2):
            health.observe("gpt-6.1", "gateway", f"r{i}")
        health.require_usable("gpt-6.1")
        health.observe("gpt-6.1", "gateway", "r3")
        with self.assertRaises(ApiError) as caught:
            health.require_usable("gpt-6.1")
        self.assertEqual((caught.exception.status, caught.exception.code), (409, "model_id_unverified"))
        health.observe("gpt-6.1", "ok", "probe")
        health.require_usable("gpt-6.1")
        self.assertEqual(health.state("gpt-6.1")["consecutive_failures"], 0)
        self.assertIsNone(health.observe("gpt-6.1", "bogus"))

    def test_seed_replays_history_in_order_and_unusable_answers_count_as_routed(self):
        for i, (status, error, at) in enumerate([("failed", GATEWAY_TEXT, "2026-01-01T00:00:0%d" % 1), ("failed", GATEWAY_TEXT, "2026-01-01T00:00:02"),
                                                  ("failed", GATEWAY_TEXT, "2026-01-01T00:00:03"), ("failed", "AGENT_SCHEMA: bad", "2026-01-01T00:00:04")]):
            self.store.put("run", {"id": f"r{i}", "mode": "agent_rmsnorm", "status": status, "error": error, "created_at": at, "finished_at": at})
        health = ModelHealth(self.store)
        state = health.state("gpt-6.1")
        self.assertEqual((state["failures"], state["successes"], state["blocked"]), (3, 1, False))

    def test_incidents_collapse_repeats_and_ignore_the_same_ref(self):
        record_incident(self.store, "model_gateway", "t", "run-a", "cf-ray: aaa111bb 503 error")
        record_incident(self.store, "model_gateway", "t", "run-b", "cf-ray: ccc222dd 503 error")
        record_incident(self.store, "model_gateway", "t", "run-b", "cf-ray: ccc222dd 503 error")
        incidents = self.store.all("incident")
        self.assertEqual((len(incidents), incidents[0]["count"], incidents[0]["refs"]), (1, 2, ["run-a", "run-b"]))

    def test_migration_is_additive_and_idempotent(self):
        self.store.put("proposal", {"id": "p1", "run_id": "a", "category": "model_gateway", "title": "gw", "evidence": GATEWAY_TEXT, "status": "proposed", "attempts": []})
        self.store.put("proposal", {"id": "p2", "run_id": "b", "category": "execution", "title": "x", "evidence": "EVALUATOR_INTEGRITY_FAILED", "status": "proposed", "attempts": []})
        self.store.put("proposal", {"id": "p3", "run_id": "c", "category": "performance", "title": "perf", "evidence": "speedup 0.95", "status": "proposed", "attempts": []})
        first = migrate(self.store, Path(self.tmp.name))
        second = migrate(self.store, Path(self.tmp.name))
        self.assertEqual((first["proposals_tagged"], second["proposals_tagged"]), (3, 0))
        self.assertEqual(sorted(p["domain"] for p in self.store.all("proposal")), ["finding", "infrastructure", "infrastructure"])
        titles = {i["category"]: i["title"] for i in self.store.all("incident")}
        self.assertNotEqual(titles["evaluator_integrity"], "x")  # named for what it is, not the stale generic title
        self.assertIn("评测器", titles["evaluator_integrity"])
        self.assertEqual(len(self.store.all("proposal")), 3)  # nothing deleted
        self.assertEqual(self.store.get("proposal", "p1")["evidence"], GATEWAY_TEXT)


def run_record(speed_pairs, rid="r1", correct=True):
    cases = [{"case_id": f"c{i}", "baseline_ms": [b] * 30 if isinstance(b, float) else b, "candidate_ms": [c] * 30 if isinstance(c, float) else c,
              "baseline_median_ms": 1.0, "candidate_median_ms": 1.0, "speedup": 1.0} for i, (b, c) in enumerate(speed_pairs)]
    return {"id": rid, "mode": "gpu_candidate", "status": "completed", "model": None, "result": {"correctness": correct, "speedup": 1.0, "cases": cases}}


class TelemetryTests(unittest.TestCase):
    def test_interval_decides_the_verdict_not_the_point_estimate(self):
        import random
        rng = random.Random(1)
        noisy = [(1.0 + rng.gauss(0, .08), 1.0 + rng.gauss(0, .08)) for _ in range(30)]
        cases = [{"baseline_ms": [b for b, _ in noisy], "candidate_ms": [c for _, c in noisy]}]
        interval = telemetry.bootstrap_speedup(cases, "seed")
        self.assertLess(interval["low"], 1.0 + 1e-9)
        self.assertGreater(interval["high"], 1.0)
        self.assertEqual(telemetry.verdict(1.2, interval, True), "no_gain")  # a lucky 1.2x with a wide interval is not a gain
        clear = telemetry.bootstrap_speedup([{"baseline_ms": [2.0, 2.01, 1.99] * 10, "candidate_ms": [1.0, 1.01, .99] * 10}], "s")
        self.assertEqual(telemetry.verdict(2.0, clear, True), "gain_candidate")
        self.assertEqual(telemetry.verdict(0.5, telemetry.bootstrap_speedup([{"baseline_ms": [1.0, 1.01, .99] * 10, "candidate_ms": [2.0, 2.01, 1.99] * 10}], "s"), True), "regression")
        self.assertEqual(telemetry.verdict(5.0, clear, False), "not_measured")
        self.assertEqual(telemetry.verdict(5.0, None, True), "no_interval")

    def test_interval_is_deterministic_and_requires_paired_samples(self):
        cases = [{"baseline_ms": [1.0, 1.1, 0.9, 1.0, 1.05], "candidate_ms": [0.5, 0.6, 0.4, 0.5, 0.55]}]
        self.assertEqual(telemetry.bootstrap_speedup(cases, "x"), telemetry.bootstrap_speedup(cases, "x"))
        self.assertIsNone(telemetry.bootstrap_speedup([{"baseline_ms": [1.0] * 3, "candidate_ms": [1.0] * 3}], "x"))
        self.assertIsNone(telemetry.bootstrap_speedup([{"baseline_ms": [1.0] * 6, "candidate_ms": [1.0] * 5}], "x"))

    def test_record_keeps_model_identity_honest_and_never_claims_verified(self):
        run = {"id": "run-1", "mode": "agent_rmsnorm", "status": "failed", "error": GATEWAY_TEXT, "model": "gpt-6.1", "result": None,
               "started_at": "2026-01-01T00:00:00+00:00", "finished_at": "2026-01-01T00:02:00+00:00"}
        row = telemetry.build(run, "fp", None, None, None)
        self.assertEqual((row["failure_category"], row["failure_domain"], row["requested_model"], row["observed_model"]), ("model_gateway", "infrastructure", "gpt-6.1", "unknown"))
        self.assertEqual((row["duration_seconds"], row["verdict"]), (120.0, "not_measured"))
        self.assertIn("not verified", row["evidence_scope"])
        gpu = telemetry.build({"id": "run-2", "mode": "gpu_triton", "status": "completed", "model": None, "result": None}, "fp", None, None, None)
        self.assertIsNone(gpu["observed_model"])

    def test_gpu_snapshot_reads_clock_power_and_throttle_when_hardware_exists(self):
        snapshot = telemetry.gpu_snapshot()
        if snapshot is None:
            self.skipTest("mx-smi unavailable")
        for key in ("xcore_mhz", "hotspot_c", "board_power_w", "sgpu_compute_quota_pct", "throttle_active"):
            self.assertIn(key, snapshot)


def sweep_runs(timings, rounds=2, repeats=3, noise=0.0):
    """timings: {config_key: ms}. Builds fake run records so analyze() is exercised without a GPU."""
    import random
    rng = random.Random(7)
    out = []
    for config in sweep.all_configs():
        for rnd in range(1, rounds + 1):
            for rep in range(1, repeats + 1):
                ms = timings[sweep.key(config)] * (1 + rng.gauss(0, noise))
                out.append({"config": config, "round": rnd, "repeat": rep, "run": {"status": "completed", "result": {
                    "correctness": True, "speedup": 1.0, "cases": [{"candidate_median_ms": ms, "baseline_median_ms": 1.0}]}}})
    return out


class SweepTests(unittest.TestCase):
    def test_space_is_the_documented_sixteen_and_spearman_handles_ties(self):
        self.assertEqual(len(sweep.all_configs()), 16)
        self.assertAlmostEqual(sweep.spearman([1, 2, 3, 4], [10, 20, 30, 40]), 1.0)
        self.assertAlmostEqual(sweep.spearman([1, 2, 3, 4], [4, 3, 2, 1]), -1.0)
        self.assertIsNone(sweep.spearman([1, 1, 1], [1, 2, 3]))

    def test_clear_winner_is_a_table_lookup_not_a_learning_problem(self):
        timings = {sweep.key(c): 1.0 for c in sweep.all_configs()}
        timings["w4r2"] = 0.5
        for k in ("w2r2", "w8r2", "w4r1"):
            timings[k] = 1.1 + 0.05 * len(k)
        analysis = sweep.analyze(sweep_runs(timings, noise=0.01))
        self.assertEqual((analysis["decision"], analysis["best"]["key"]), ("table_lookup", "w4r2"))
        self.assertGreaterEqual(analysis["spearman_between_rounds"], 0.5)
        self.assertEqual(analysis["configs_measured"], 16)

    def test_equal_configs_have_nothing_to_optimize(self):
        analysis = sweep.analyze(sweep_runs({sweep.key(c): 1.0 for c in sweep.all_configs()}, noise=0.03))
        self.assertIn(analysis["decision"], ("no_separation", "noise_dominated", "large_tie_set"))
        self.assertNotEqual(analysis["decision"], "table_lookup")

    def test_irreproducible_ranking_is_flagged_as_noise(self):
        import random
        rng = random.Random(3)
        runs = sweep_runs({sweep.key(c): 1.0 for c in sweep.all_configs()}, noise=0.0)
        for item in runs:  # each round gets an unrelated random ordering with real-sized gaps
            item["run"]["result"]["cases"][0]["candidate_median_ms"] = 1.0 + rng.random() * 0.5
        analysis = sweep.analyze(runs)
        self.assertNotEqual(analysis["decision"], "table_lookup")

    def test_failures_are_counted_and_too_little_data_is_reported_as_such(self):
        runs = sweep_runs({sweep.key(c): 1.0 for c in sweep.all_configs()})
        for item in runs[:6]:
            item["run"] = {"status": "failed", "result": None}
        analysis = sweep.analyze(runs)
        self.assertEqual(analysis["runs_failed"], 6)
        few = sweep.analyze([r for r in runs if r["config"]["num_warps"] == 1 and r["config"]["rows_per_program"] == 1])
        self.assertEqual(few["decision"], "insufficient_data")

    def test_scores_use_absolute_time_so_a_drifting_baseline_cannot_reorder_configs(self):
        slow = {"status": "completed", "result": {"correctness": True, "speedup": 3.0, "cases": [{"candidate_median_ms": 2.0, "baseline_median_ms": 6.0}]}}
        fast = {"status": "completed", "result": {"correctness": True, "speedup": 1.5, "cases": [{"candidate_median_ms": 1.0, "baseline_median_ms": 1.5}]}}
        self.assertLess(sweep.score_of(fast)["candidate_ms"], sweep.score_of(slow)["candidate_ms"])
        self.assertIsNone(sweep.score_of({"status": "completed", "result": {"correctness": False, "cases": [{}]}}))


class TransportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.store = Store(Path(cls.tmp.name) / "t.sqlite3")
        for i in range(12):
            cls.store.put("run", {"id": f"big-{i}", "mode": "gpu_llm", "method": "ngram", "status": "completed", "created_at": f"2026-01-01T00:00:{i:02d}",
                                  "asset": {"files": ["x" * 50] * 40}, "candidate": {"blob": "y" * 5000},
                                  "result": {"speedup": 1.1, "cases": [{"case_id": "c", "speedup": 1.1, "samples": {"baseline": [1.0] * 800}}]}})
        cls.runner = Runner(ROOT, cls.store, Path(cls.tmp.name))
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(cls.store, cls.runner, TOKEN, {"127.0.0.1", "localhost"}))
        cls.port = cls.server.server_port
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        deadline = time.monotonic() + 60
        while cls.runner.environment_loading and time.monotonic() < deadline:
            time.sleep(.1)
        cls.tmp.cleanup()

    def call(self, method, path, body=None, headers=None, conn=None):
        own = conn is None
        conn = conn or http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        raw = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        conn.request(method, path, body=raw, headers={"Content-Type": "application/json", **(headers or {})})
        response = conn.getresponse()
        data = response.read()
        if own:
            conn.close()
        text = gzip.decompress(data) if response.getheader("Content-Encoding") == "gzip" else data
        try:
            parsed = json.loads(text) if text else None
        except ValueError:
            parsed = None
        return response.status, parsed, response

    def auth(self, extra=None):
        return {"Authorization": "Bearer " + TOKEN, **(extra or {})}

    def test_reads_open_writes_need_the_token(self):
        self.assertEqual(self.call("GET", "/api/health")[0], 200)
        self.assertEqual(self.call("GET", "/api/state")[0], 200)
        status, body, _ = self.call("POST", "/api/runs", {"mode": "cpu_smoke", "method": "ngram"})
        self.assertEqual((status, body["detail"]["code"]), (401, "unauthorized"))
        self.assertEqual(self.call("POST", "/api/runs", {"mode": "cpu_smoke", "method": "ngram"}, {"Authorization": "Bearer wrong" + "x" * 30})[0], 401)
        self.assertEqual(self.call("POST", "/api/runs", {"mode": "shell"}, self.auth())[0], 400)

    def test_cookie_session_replaces_the_header_for_the_browser(self):
        self.assertEqual(self.call("POST", "/api/session", {"token": "nope"})[0], 401)
        status, _, response = self.call("POST", "/api/session", {"token": TOKEN})
        cookie = response.getheader("Set-Cookie")
        self.assertEqual(status, 200)
        self.assertTrue(all(flag in cookie for flag in ("HttpOnly", "SameSite=Strict")))
        self.assertEqual(self.call("POST", "/api/runs", {"mode": "shell"}, {"Cookie": cookie.split(";")[0]})[0], 400)  # authorized, then rejected on content

    def test_unlisted_host_header_is_refused_for_reads_and_writes(self):
        self.assertEqual(self.call("GET", "/api/health", headers={"Host": "attacker.example:8000"})[0], 403)
        self.assertEqual(self.call("POST", "/api/runs", {"mode": "cpu_smoke"}, self.auth({"Host": "attacker.example"}))[0], 403)
        self.assertEqual(self.call("GET", "/api/health", headers={"Host": "localhost:8000"})[0], 200)

    def test_idempotency_replays_conflicts_and_stays_retryable_after_a_failure(self):
        key = {"Idempotency-Key": "key-replay-0001"}
        first = self.call("POST", "/api/runs", {"mode": "cpu_smoke", "method": "ngram"}, self.auth(key))
        again = self.call("POST", "/api/runs", {"mode": "cpu_smoke", "method": "ngram"}, self.auth(key))
        self.assertEqual((first[0], again[0], again[2].getheader("Idempotent-Replay")), (201, 201, "true"))
        self.assertEqual(first[1]["id"], again[1]["id"])
        clash = self.call("POST", "/api/runs", {"mode": "cpu_smoke", "method": "ngram", "title": "other"}, self.auth(key))
        self.assertEqual((clash[0], clash[1]["detail"]["code"]), (409, "idempotency_key_reuse"))
        bad = {"Idempotency-Key": "key-failing-0002"}
        self.assertEqual(self.call("POST", "/api/runs", {"mode": "shell"}, self.auth(bad))[0], 400)
        self.assertEqual(self.call("POST", "/api/runs", {"mode": "shell"}, self.auth(bad))[0], 400)  # not cached as a success, not a key-reuse conflict
        self.assertEqual(self.call("POST", "/api/runs", {}, self.auth({"Idempotency-Key": "short"}))[1]["detail"]["code"], "bad_idempotency_key")

    def test_list_state_is_slim_gzipped_and_revalidates_with_etag(self):
        full_size = len(json.dumps(self.call("GET", "/api/state?full=1")[1]).encode())
        status, body, response = self.call("GET", "/api/state", headers={"Accept-Encoding": "gzip"})
        etag = response.getheader("ETag")
        self.assertEqual((status, response.getheader("Content-Encoding")), (200, "gzip"))
        self.assertLess(len(json.dumps(body).encode()), full_size / 3)
        run = next(r for r in body["runs"] if r["id"] == "big-0")
        self.assertNotIn("asset", run)
        self.assertNotIn("samples", run["result"]["cases"][0])
        self.assertEqual(run["result"]["cases"][0]["speedup"], 1.1)
        self.assertEqual(self.call("GET", "/api/state", headers={"Accept-Encoding": "gzip", "If-None-Match": etag})[0:1], (304,))
        detail = self.call("GET", "/api/runs/big-0")[1]["run"]  # the detail view keeps every raw sample
        self.assertEqual(len(detail["result"]["cases"][0]["samples"]["baseline"]), 800)
        self.assertEqual(slim_run({"id": "x", "error": "e" * 5000})["error"], "e" * 700)

    def test_event_cursor_is_global_incremental_and_detects_a_reset(self):
        for i in range(3):
            self.store.event(f"run-{i % 2}", "stage", f"m{i}")
        _, page, _ = self.call("GET", "/api/events?after=0&limit=2")
        self.assertEqual(len(page["events"]), 2)
        _, rest, _ = self.call("GET", f"/api/events?after={page['next_cursor']}")
        self.assertTrue(all(e["seq"] > page["next_cursor"] for e in rest["events"]))
        self.assertEqual(self.call("GET", "/api/events?after=999999999")[1]["reset"], True)
        self.assertEqual(self.call("GET", "/api/events?after=abc")[0], 400)
        scoped = self.store.events("run-0", after=page["events"][0]["seq"])
        self.assertTrue(all(e["seq"] > page["events"][0]["seq"] for e in scoped))

    def test_connection_is_kept_alive_and_oversize_bodies_do_not_poison_it(self):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        for _ in range(3):
            status, _, response = self.call("GET", "/api/health", conn=conn)
            self.assertEqual(status, 200)
            self.assertEqual(response.version, 11)
        conn.close()
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        status, body, _ = self.call("POST", "/api/runs", b"x" * 70000, self.auth(), conn=conn)
        self.assertEqual((status, body["detail"]["code"]), (413, "payload_too_large"))
        conn.close()
        small = self.call("POST", "/api/runs", b"{}", self.auth())  # the server is still healthy afterwards
        self.assertEqual(small[0], 201)

    def test_unexpected_faults_become_a_500_with_a_request_id(self):
        original = self.runner.cancel
        self.runner.cancel = lambda identity: (_ for _ in ()).throw(KeyError("boom"))
        try:
            status, body, _ = self.call("POST", "/api/runs/anything/cancel", {}, self.auth())
        finally:
            self.runner.cancel = original
        self.assertEqual((status, body["detail"]["code"]), (500, "internal_error"))
        self.assertTrue(body["detail"]["request_id"].startswith("req-"))
        self.assertNotIn("boom", json.dumps(body))
        self.assertEqual(self.call("GET", "/api/health")[0], 200)

    def test_a_malformed_read_path_is_a_500_not_a_dropped_connection(self):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        status, body, _ = self.call("GET", "/api/automation/", conn=conn)
        self.assertEqual((status, body["detail"]["code"]), (500, "internal_error"))
        self.assertEqual(self.call("GET", "/api/health", conn=conn)[0], 200)  # the same connection still works
        conn.close()

    def test_learning_endpoints_are_read_only_views_of_recorded_data(self):
        view = self.call("GET", "/api/learning")[1]
        self.assertIn("nothing here is verified", view["scope"])
        self.assertIn("blocked", view["model_health"])  # the page reads this flag; the raw record has no such key
        self.assertEqual(self.call("GET", "/api/models/health")[1]["threshold"], 3)
        self.assertEqual(self.call("GET", "/api/health")[1]["auth"], "token")
        self.assertEqual(self.call("GET", "/api/sweeps")[0], 200)
        self.assertEqual(self.call("POST", "/api/sweeps", {"repeats": 99}, self.auth())[1]["detail"]["code"], "bad_request")


class QueueSeparationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = Store(Path(self.tmp.name) / "t.sqlite3")
        self.runner = Runner(ROOT, self.store, Path(self.tmp.name))

    def tearDown(self):
        deadline = time.monotonic() + 60
        while self.runner.environment_loading and time.monotonic() < deadline:
            time.sleep(.1)
        self.tmp.cleanup()

    def test_agent_calls_use_their_own_queue_and_do_not_wait_for_the_gpu_slot(self):
        self.assertIs(self.runner.queue_for("codex"), self.runner.pending_agent)
        self.assertIs(self.runner.queue_for("agent_rmsnorm"), self.runner.pending_agent)
        self.assertIs(self.runner.queue_for("gpu_candidate"), self.runner.pending)
        self.assertIs(self.runner.queue_for("cpu_smoke"), self.runner.pending)

    def test_environment_fault_leaves_an_incident_while_a_finding_still_creates_a_proposal(self):
        self.store.put("run", {"id": "a", "mode": "codex", "status": "running", "created_at": "t"})
        self.runner.fail("a", GATEWAY_TEXT)
        self.store.put("run", {"id": "b", "mode": "gpu_candidate", "status": "running", "created_at": "t"})
        self.runner.fail("b", "CORRECTNESS_FAILED: candidate masked boundary 3x513, max_abs_error=0.05031")
        self.assertEqual([p["category"] for p in self.store.all("proposal")], ["correctness"])
        self.assertEqual([(i["category"], i["count"]) for i in self.store.all("incident")], [("model_gateway", 1)])
        self.assertEqual(self.runner.health.state("gpt-6.1")["consecutive_failures"], 1)

    def test_a_blocked_model_id_rejects_new_model_runs_with_a_stable_code(self):
        from unittest.mock import patch
        for i in range(3):
            self.runner.health.observe("gpt-6.1", "gateway", f"x{i}")
        with self.assertRaises(ApiError) as caught:
            self.runner.submit({"mode": "agent_rmsnorm", "method": "rmsnorm", "candidate_id": "c"}, candidate_snapshot={"id": "c", "screening": {}})
        self.assertEqual(caught.exception.code, "model_id_unverified")
        # This checks admission and routing, not a paid model request. Keep fixtures out of live CLIs.
        with patch.object(self.runner.pending,'put') as cpu,patch.object(self.runner.pending_agent,'put') as agent:
            self.runner.submit({"mode": "cpu_smoke", "method": "ngram"})
            self.runner.submit({"mode": "codex", "method": "research", "objective": "connection probe"})
            cpu.assert_called_once();agent.assert_called_once()


if __name__ == "__main__":
    unittest.main()


class FakeGpuRunner:
    """Stands in for Runner so the sweep orchestration runs without a GPU: same submit contract, instant results."""
    def __init__(self, store, change_after=None):
        import queue
        self.store, self.pending, self.active_id = store, queue.Queue(), None
        self.environment = {"fingerprint": "fixture-env"}
        self.submitted, self.cancelled_runs, self.change_after, self.on_submit = [], [], change_after, None

    def integrity(self):
        return {"harness/evaluate.py": "changed" if self.change_after is not None and len(self.submitted) >= self.change_after else "same"}

    def submit(self, data, *, candidate_snapshot=None, agent_proposal=None):
        from harness.kernel_template import validate_proposal
        validate_proposal(agent_proposal)  # the real runner rejects anything the sweep builds wrongly
        self.submitted.append(data)
        ms = 1.0 + 0.01 * data["sweep_repeat"]
        run = {**data, "id": f"fake-{len(self.submitted):03d}", "status": "completed", "agent_proposal": agent_proposal,
               "result": {"correctness": True, "speedup": 2.0, "cases": [{"candidate_median_ms": ms, "baseline_median_ms": 2.0 * ms}]}}
        self.store.put("run", run)
        if self.on_submit:
            self.on_submit(len(self.submitted))
        return run

    def cancel(self, identity):
        self.cancelled_runs.append(identity)


class SweepOrchestrationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = Store(Path(self.tmp.name) / "t.db")

    def tearDown(self):
        self.tmp.cleanup()

    def finish(self, sweeps, sweep_id, seconds=20):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            record = self.store.get("sweep", sweep_id)
            if record["status"] != "running" and not sweeps.active:
                return record
            time.sleep(.05)
        self.fail("sweep did not finish")

    def test_every_configuration_runs_once_per_repeat_in_a_reproducible_shuffled_order(self):
        runner = FakeGpuRunner(self.store)
        sweeps = sweep.Sweeps(runner)
        started = sweeps.start(repeats=2, rounds=2)
        record = self.finish(sweeps, started["id"])
        self.assertEqual((record["status"], record["model"], len(runner.submitted)), ("completed", None, 16 * 2 * 2))
        for rnd in (1, 2):
            for repeat in (1, 2):
                batch = [d for d in runner.submitted if d["sweep_round"] == rnd and d["sweep_repeat"] == repeat]
                self.assertEqual(sorted(d["title"].split(" · ")[1] for d in batch), sorted(sweep.key(c) for c in sweep.all_configs()))
        order = lambda r, k: [d["title"].split(" · ")[1] for d in runner.submitted if d["sweep_round"] == r and d["sweep_repeat"] == k]
        self.assertNotEqual(order(1, 1), order(1, 2))  # not the same fixed order every pass
        self.assertTrue(all(d["mode"] == "gpu_candidate" and d["sweep_id"] == started["id"] for d in runner.submitted))
        self.assertEqual(record["analysis"]["configs_measured"], 16)
        self.assertEqual(record["analysis"]["runs_total"], 64)
        self.assertIsNone(sweeps.active)

    def test_start_refuses_a_busy_gpu_a_second_sweep_and_out_of_range_budgets(self):
        runner = FakeGpuRunner(self.store)
        sweeps = sweep.Sweeps(runner)
        for kwargs in ({"repeats": 0}, {"repeats": 6}, {"rounds": 4}, {"repeats": "3"}):
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                sweeps.start(**kwargs)
        runner.active_id = "run-busy"
        with self.assertRaises(ApiError) as busy:
            sweeps.start()
        self.assertEqual((busy.exception.status, busy.exception.code), (409, "gpu_busy"))
        runner.active_id = None
        runner.pending.put("queued-run")
        with self.assertRaises(ApiError):
            sweeps.start()
        self.assertEqual(self.store.all("sweep"), [])  # a refused start leaves no record behind

    def test_a_changed_evaluator_stops_the_sweep_instead_of_mixing_versions(self):
        runner = FakeGpuRunner(self.store, change_after=5)
        sweeps = sweep.Sweeps(runner)
        record = self.finish(sweeps, sweeps.start(repeats=1, rounds=1)["id"])
        self.assertEqual(record["status"], "blocked")
        self.assertIn("CONTROLLER_CHANGED", record["error"])
        self.assertEqual(len(runner.submitted), 5)
        self.assertEqual(record["analysis"]["configs_measured"], 5)  # what was measured is kept, and labelled as partial

    def test_cancel_stops_submitting_and_keeps_the_partial_result(self):
        runner = FakeGpuRunner(self.store)
        sweeps = sweep.Sweeps(runner)
        runner.on_submit = lambda n: sweeps.cancel(self.store.all("sweep")[0]["id"]) if n == 3 else None
        record = self.finish(sweeps, sweeps.start(repeats=1, rounds=1)["id"])
        self.assertEqual((record["status"], len(runner.submitted)), ("cancelled", 3))

    def test_a_restart_marks_an_interrupted_sweep_instead_of_leaving_it_running(self):
        self.store.put("sweep", {"id": "sweep-old", "status": "running", "created_at": "t", "runs": []})
        sweep.Sweeps(FakeGpuRunner(self.store))
        self.assertEqual(self.store.get("sweep", "sweep-old")["status"], "interrupted")


class SweepFailureHandlingTests(unittest.TestCase):
    def test_a_deterministic_hardware_limit_is_a_result_with_its_reason(self):
        runs = sweep_runs({sweep.key(c): 1.0 for c in sweep.all_configs()}, rounds=1, repeats=2, noise=0.02)
        limit = "RuntimeError: Triton Error [MACA]: memory size or pointer value too large to fit in 32 bit"
        for item in runs:
            if sweep.key(item["config"]) == "w1r8":
                item["run"] = {"status": "failed", "result": None, "error": "Traceback...\n  File x\n" + limit + "\n"}
        analysis = sweep.analyze(runs)
        row = next(r for r in analysis["table"] if r["key"] == "w1r8")
        self.assertEqual((row["n"], row["failed"], row["median_ms"]), (0, 2, None))
        self.assertEqual(row["failure_reasons"], [limit])
        self.assertEqual(analysis["configs_measured"], 15)
        self.assertEqual(analysis["configs_total"], 16)

    def test_one_measurement_per_configuration_cannot_support_a_verdict(self):
        analysis = sweep.analyze(sweep_runs({sweep.key(c): 1.0 + 0.01 * i for i, c in enumerate(sweep.all_configs())}, rounds=1, repeats=1))
        self.assertEqual(analysis["decision"], "insufficient_data")
        self.assertIn("at least twice", analysis["reason"])
        self.assertIsNone(analysis["sigma_relative"])

    def test_sweep_failures_do_not_create_one_proposal_per_repeat(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = Store(Path(tmp) / "t.db")
            runner = Runner.__new__(Runner)
            runner.store, runner.lock = store, threading.RLock()
            for i in range(3):
                store.put("run", {"id": f"s{i}", "mode": "gpu_candidate", "status": "running", "created_at": "t", "sweep_id": "sweep-x"})
                runner.fail(f"s{i}", "RuntimeError: Triton Error [MACA]: memory size or pointer value too large to fit in 32 bit")
            store.put("run", {"id": "plain", "mode": "gpu_candidate", "status": "running", "created_at": "t"})
            runner.fail("plain", "CORRECTNESS_FAILED: candidate masked boundary 3x513")
            self.assertEqual([p["run_id"] for p in store.all("proposal")], ["plain"])
