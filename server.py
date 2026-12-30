#!/usr/bin/env python3
"""MXPilot local workbench. Python standard library only."""
import argparse
import gzip
import hashlib
import hmac
import io
import json
import mimetypes
import os
from pathlib import Path
import secrets
import threading
import time
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from harness.catalog import METHODS, MODES, SOURCES
from harness.runner import Runner
from harness.store import Store
from harness.discovery import Discovery
from harness.laboratory import Laboratory
from harness.automation import Automation
from harness.sweep import Sweeps
from harness import telemetry
from harness.store import now
from harness.failures import ApiError, migrate
from harness.config_reference import lookup

ROOT = Path(__file__).resolve().parent
LOOPBACK_NAMES = {"127.0.0.1", "localhost", "[::1]", "::1"}
HEAVY_RUN_KEYS = {"candidate", "asset", "prompt_suite", "llm_profile"}
HEAVY_CASE_KEYS = {"samples", "baseline_ms", "candidate_ms"}
IDEMPOTENT_LIMIT = 500
MAX_BODY = 65536


def slim_run(run):
    """List view of a run. The detail endpoint keeps every field, including raw timing samples."""
    out = {k: v for k, v in run.items() if k not in HEAVY_RUN_KEYS}
    if out.get("error"):
        out["error"] = str(out["error"])[-700:]
    result = out.get("result")
    if isinstance(result, dict):
        result = {k: v for k, v in result.items() if k not in ("boundary_checks", "asset")}
        if isinstance(result.get("cases"), list):
            result["cases"] = [{k: v for k, v in c.items() if k not in HEAVY_CASE_KEYS} if isinstance(c, dict) else c for c in result["cases"]]
        out["result"] = result
    return out


def learning_view(store, sweeps, health):
    telemetry_rows = store.all("telemetry")
    verdicts = {}
    for row in telemetry_rows:
        verdicts[row["verdict"]] = verdicts.get(row["verdict"], 0) + 1
    available = store.all("sweep")
    current = next((s for s in available if s['id'] == sweeps.active), None)
    finished = [s for s in available if s.get("analysis")]
    proposals = store.all("proposal")
    return {"model_health": health.state("gpt-6.1"),
            "incidents": sorted(store.all("incident"), key=lambda i: i.get("last_seen_at", ""), reverse=True),
            "telemetry": {"count": len(telemetry_rows), "verdicts": verdicts, "recent": telemetry_rows[:30]},
            "sweep": {"active_id": sweeps.active, "latest": current or (finished[0] if finished else None)},
            "proposals": {"findings": sum(1 for p in proposals if p.get("domain") != "infrastructure"),
                          "infrastructure": sum(1 for p in proposals if p.get("domain") == "infrastructure")},
            "scope": "derived from recorded runs; exploratory; nothing here is verified"}


def slim_loop(loop):
    return {k: v for k, v in loop.items() if k != "candidate_snapshot"}


def make_handler(store, runner, token=None, allowed_hosts=None):
    """token=None disables the write gate (tests and trusted dev only). allowed_hosts=None disables Host filtering."""
    research = getattr(runner, "research", None)
    if research is None:
        research = runner.research = Discovery(ROOT, store, runner.runtime, lambda: runner.environment)
    laboratory = getattr(runner, "laboratory", None)
    if laboratory is None:
        laboratory = runner.laboratory = Laboratory(runner)
    automation = getattr(runner, "automation", None)
    if automation is None:
        automation = runner.automation = Automation(runner)
    sweeps = getattr(runner, "sweeps", None)
    if sweeps is None:
        sweeps = runner.sweeps = Sweeps(runner)
    idempotency_lock = threading.Lock()
    with store.connect() as db:  # a crash mid-request must not leave a key stuck in "in progress"
        db.execute("DELETE FROM records WHERE kind='idempotency' AND json_extract(data,'$.state')='in_flight'")

    class Handler(BaseHTTPRequestHandler):
        server_version = "MXPilot/0.1"
        # Keep-alive matters over an SSH tunnel: every new TCP connection is a new tunnel channel.
        protocol_version = "HTTP/1.1"
        timeout = 65

        def log_message(self, fmt, *args):
            if not self.path.startswith(("/api/state", "/api/events", "/api/health")):
                super().log_message(fmt, *args)

        def send(self, code, data, content_type="application/json; charset=utf-8", filename=None, extra=None):
            payload = json.dumps(data, ensure_ascii=False).encode() if content_type.startswith("application/json") else data
            etag = None
            if self.command == "GET" and code == 200 and content_type.startswith("application/json") and len(payload) > 1024:
                etag = '"' + hashlib.sha256(payload).hexdigest()[:20] + '"'
                if self.headers.get("If-None-Match") == etag:
                    self.send_response(304)
                    self.send_header("ETag", etag)
                    self.send_header("Cache-Control", "no-cache")
                    self.end_headers()
                    return
            compressed = False
            if len(payload) > 1024 and "gzip" in self.headers.get("Accept-Encoding", "") and (
                    content_type.startswith(("application/json", "text/", "application/javascript", "text/javascript"))):
                payload, compressed = gzip.compress(payload, 5), True
            self.send_response(code)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(payload)))
            if compressed:
                self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
            if etag:
                self.send_header("ETag", etag)
                self.send_header("Cache-Control", "no-cache")
            else:
                self.send_header("Cache-Control", "no-store")
            for name, value in (extra or {}).items():
                self.send_header(name, value)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "same-origin")
            self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'")
            if filename:
                self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
            self.end_headers()
            try:
                self.wfile.write(payload)
            except (BrokenPipeError, ConnectionResetError):
                pass

        def host_allowed(self):
            if allowed_hosts is None:
                return True
            host = (self.headers.get("Host") or "").lower()
            name = host.rsplit(":", 1)[0] if not host.startswith("[") else host.split("]")[0] + "]"
            return name in allowed_hosts

        def authorized(self):
            if token is None:
                return True
            header = self.headers.get("Authorization", "")
            given = header[7:] if header.startswith("Bearer ") else self.headers.get("X-MXPilot-Token", "")
            if not given:
                for part in self.headers.get("Cookie", "").split(";"):
                    name, _, value = part.strip().partition("=")
                    if name == "mxpilot_token":
                        given = value
            return bool(given) and hmac.compare_digest(given.encode(), token.encode())

        def error(self, status, code, message, retryable=False):
            request_id = self.headers.get("X-Request-Id") or "req-" + secrets.token_hex(4)
            # `error` stays a string so the existing UI keeps working; `detail` is the structured form for the local console.
            return self.send(status, {"error": message, "detail": {"code": code, "message": message, "retryable": retryable, "request_id": request_id}})

        def do_GET(self):
            try:
                self.route_get()
            except (BrokenPipeError, ConnectionResetError):
                self.close_connection = True
            except Exception as exc:  # noqa: BLE001 - keep one bad request from dropping a keep-alive connection
                request_id = "req-" + secrets.token_hex(4)
                self.log_error("unhandled %s in GET %s [%s]", type(exc).__name__, self.path, request_id)
                self.error(500, "internal_error", "服务内部错误")

        def route_get(self):
            if not self.host_allowed():
                return self.error(403, "host_not_allowed", "Host 不在允许列表内")
            parsed = urlsplit(self.path)
            path, query = parsed.path, parse_qs(parsed.query)
            if path == "/api/session":
                return self.send(200, {"token_required": token is not None, "authenticated": self.authorized()})
            if path == "/api/health":
                return self.send(200, {"ok": True, "version": "0.1.0", "auth": "token" if token else "none",
                                       "queue": {"gpu_active": runner.active_id, "gpu_queued": runner.pending.qsize(),
                                                 "agent_active": runner.agent_active_id, "agent_queued": runner.pending_agent.qsize()},
                                       "event_cursor": store.events_after(2**62, 1)[1]})
            if path == "/api/events":
                try:
                    after = int(query.get("after", ["0"])[0])
                    limit = min(500, max(1, int(query.get("limit", ["200"])[0])))
                except ValueError:
                    return self.error(400, "bad_cursor", "after 与 limit 必须是整数")
                events, newest = store.events_after(after, limit)
                return self.send(200, {"events": events, "next_cursor": events[-1]["seq"] if events else after, "newest": newest,
                                       "reset": after > newest})
            if path == "/api/learning":
                return self.send(200, {**learning_view(store, sweeps, runner.health), "config_reference": lookup(runner)})
            if path == "/api/config-reference":
                return self.send(200, lookup(runner))
            if path == "/api/telemetry":
                limit = min(200, max(1, int(query.get("limit", ["50"])[0])))
                return self.send(200, {"items": store.all("telemetry")[:limit]})
            if path == "/api/incidents":
                return self.send(200, {"items": store.all("incident")})
            if path == "/api/sweeps":
                return self.send(200, {"active_id": sweeps.active, "items": store.all("sweep")})
            if path.startswith("/api/sweeps/"):
                sweep = store.get("sweep", path.strip("/").split("/")[2])
                return self.send(200 if sweep else 404, sweep or {"error": "扫描不存在"})
            if path == "/api/models/health":
                return self.send(200, runner.health.state("gpt-6.1"))
            if path == "/api/automation":
                return self.send(200, automation.state())
            if path == "/api/experience":
                return self.send(200, {"items": automation.experiences(query.get('q',[''])[0],limit=100,
                                                                       include_infrastructure=query.get('include',[''])[0]=='infrastructure')})
            if path.startswith('/api/automation/'):
                parts=path.strip('/').split('/');identity=parts[2]
                session=store.get('automation',identity)
                if not session:return self.send(404,{'error':'自动化任务不存在'})
                if len(parts)==3:return self.send(200,{'session':session,'events':store.events(identity)})
                if len(parts)==4 and parts[3]=='artifacts':
                    folder=runner.runtime/'automation'/identity;buffer=io.BytesIO()
                    with zipfile.ZipFile(buffer,'w',zipfile.ZIP_DEFLATED) as archive:
                        archive.writestr('session.json',json.dumps(session,ensure_ascii=False,indent=2))
                        for file in folder.rglob('*'):
                            if file.is_file() and not file.is_symlink() and file.resolve().is_relative_to(folder.resolve()) and file.stat().st_size<5_000_000:
                                archive.write(file,str(file.relative_to(folder)))
                    return self.send(200,buffer.getvalue(),'application/zip',filename=identity+'-artifacts.zip')
            if path == "/api/loops":
                return self.send(200, {"active_id": laboratory.active, "loops": [slim_loop(l) for l in store.all("loop")]})
            if path == "/api/assets":
                return self.send(200, runner.assets.state())
            if path == "/api/discovery":
                return self.send(200, research.state())
            if path == "/api/knowledge/search":
                return self.send(200, {"query": query.get("q", [""])[0], "results": research.knowledge.search(query.get("q", [""])[0]),
                                       "snapshot": research.knowledge.snapshot(), "indexed_documents": len(research.knowledge.documents())})
            if path == "/api/knowledge/page":
                try:
                    page = research.knowledge.page(query.get("path", [""])[0])
                    return self.send(200 if page else 404, page or {"error": "文档不存在"})
                except ValueError as exc:
                    return self.send(404, {"error": str(exc)})
            if path.startswith("/api/discovery/") and path.endswith("/export"):
                identity = path.strip("/").split("/")[2]
                scan = store.get("scan", identity)
                if not scan:
                    return self.send(404, {"error": "检索任务不存在"})
                report = runner.runtime/"discovery"/identity/"report.json"
                if not report.exists():
                    return self.send(409, {"error": "检索尚未产出报告"})
                return self.send(200, json.loads(report.read_text()), filename=identity+".json")
            if path == "/api/state":
                runs = store.all("run")
                full = query.get("full", ["0"])[0] == "1"
                last_agent = next((r for r in runs if r["mode"] in ["codex", "agent_rmsnorm"]), None)
                agent_status = ("ready" if last_agent["status"] == "completed" else
                                "error" if last_agent["status"] == "failed" else last_agent["status"]) if last_agent else "untested"
                knowledge = research.knowledge.snapshot()
                if knowledge and not full:
                    knowledge = {k: v for k, v in knowledge.items() if k not in ("sha256",)}
                scans = store.all("scan")
                latest = scans[0] if scans else None
                discovery_summary = {"active_id": research.active, "latest": {k: v for k, v in latest.items() if k not in ["providers", "environment"]} if latest else None,
                                     "settings": research.settings(), "candidate_count": len(store.all("candidate")), "knowledge_job": research.knowledge_job,
                                     "indexed_documents": len(research.knowledge.documents())}
                preflight_path = runner.runtime/"framework-preflight.json"
                try:
                    preflight = json.loads(preflight_path.read_text())
                except (OSError, ValueError):
                    preflight = None
                return self.send(200, {"app": "MXPilot", "version": "0.1.0", "model": "gpt-6.1", "executor": "Codex CLI", "knowledge": knowledge,
                                       "runs": runs if full else [slim_run(r) for r in runs], "proposals": store.all("proposal"), "methods": METHODS, "sources": SOURCES,
                                       "modes": MODES, "environment": runner.environment, "environment_loading": runner.environment_loading,
                                       "environment_error": runner.environment_error, "active_id": runner.active_id,
                                       "agent_status": agent_status, "agent_last_run": last_agent["id"] if last_agent else None,
                                       "discovery": discovery_summary, "loops": store.all("loop") if full else [slim_loop(l) for l in store.all("loop")],
                                       "assets": runner.assets.state(), "framework_preflight": preflight, "automation": automation.state(),
                                       "agent_active_id": runner.agent_active_id, "model_health": runner.health.state("gpt-6.1"),
                                       "learning": {"incidents": len(store.all("incident")), "telemetry": len(store.all("telemetry")),
                                                    "sweep_active_id": sweeps.active}})
            if path.startswith("/api/runs/"):
                parts = path.strip("/").split("/")
                run = store.get("run", parts[2]) if len(parts) >= 3 else None
                if not run:
                    return self.send(404, {"error": "任务不存在"})
                if len(parts) == 3:
                    return self.send(200, {"run": run, "events": store.events(run["id"])})
                if len(parts) == 4 and parts[3] == "export":
                    integrity_file = runner.runtime/run["id"]/"evaluator-integrity.json"
                    report = {"run": run, "events": store.events(run["id"]),
                              "evaluator_integrity": json.loads(integrity_file.read_text()) if integrity_file.exists() else None,
                              "proposals": [p for p in store.all("proposal") if p.get("run_id") == run["id"]]}
                    self.send(200, report, filename=run["id"]+".json")
                    return
                if len(parts) == 4 and parts[3] == "artifacts":
                    folder = runner.runtime/run["id"]
                    buffer = io.BytesIO()
                    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
                        archive.writestr("run.json", json.dumps(run, ensure_ascii=False, indent=2))
                        archive.writestr("events.json", json.dumps(store.events(run["id"]), ensure_ascii=False, indent=2))
                        candidates = [folder/name for name in ["task.json", "result.json", "evaluator-integrity.json", "process.log", "agent-final.txt", "candidate.py", "candidate-config.json", "patch-manifest.json", "candidate.patch", "failure-evidence.json"]]
                        candidates += list((folder/"evaluator").glob("*.py"))
                        for f in candidates:
                            if f.is_file() and not f.is_symlink() and f.resolve().is_relative_to(folder.resolve()):
                                archive.write(f, str(f.relative_to(folder)))
                    return self.send(200, buffer.getvalue(), "application/zip", filename=run["id"]+"-artifacts.zip")
            rel = "index.html" if path == "/" else path.lstrip("/")
            f = (ROOT/"static"/rel).resolve()
            if not f.is_relative_to((ROOT/"static").resolve()) or not f.is_file():
                return self.send(404, {"error": "页面不存在"})
            mime = mimetypes.guess_type(f.name)[0] or "application/octet-stream"
            return self.send(200, f.read_bytes(), mime + ("; charset=utf-8" if mime.startswith("text/") or "javascript" in mime else ""))

        def do_POST(self):
            # Read the body before any early return: on a keep-alive connection unread bytes would corrupt the next request.
            if "chunked" in self.headers.get("Transfer-Encoding", "").lower():
                self.close_connection = True
                return self.error(411, "length_required", "不支持分块请求体，请提供 Content-Length")
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length < 0:
                    raise ValueError
            except ValueError:
                self.close_connection = True
                return self.error(400, "bad_length", "请求长度无效")
            if length > MAX_BODY:
                self.close_connection = True
                return self.error(413, "payload_too_large", "请求过大")
            raw = self.rfile.read(length) if length else b""
            if not self.host_allowed():
                return self.error(403, "host_not_allowed", "Host 不在允许列表内")
            # Local UI mutations must be same-origin; do not enable wildcard CORS.
            origin = self.headers.get("Origin")
            if origin and urlsplit(origin).netloc != self.headers.get("Host"):
                return self.error(403, "cross_origin", "仅接受同源请求")
            if urlsplit(self.path).path == "/api/session":
                try:
                    given = str(json.loads(raw or b"{}").get("token", ""))
                except (ValueError, AttributeError):
                    given = ""
                if token is None or not hmac.compare_digest(given.encode(), token.encode()):
                    return self.error(401, "unauthorized", "令牌不正确")
                return self.send(200, {"authenticated": True}, extra={
                    "Set-Cookie": f"mxpilot_token={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000"})
            if token is not None and not self.authorized():
                return self.error(401, "unauthorized", "写操作需要访问令牌")
            key = self.headers.get("Idempotency-Key")
            if key is not None and not (8 <= len(key) <= 128 and key.isprintable() and "/" not in key):
                return self.error(400, "bad_idempotency_key", "Idempotency-Key 长度应为 8–128 个可打印字符")
            fingerprint = hashlib.sha256((urlsplit(self.path).path + "\0").encode() + raw).hexdigest()
            if key:
                with idempotency_lock:
                    saved = store.get("idempotency", key)
                    if saved and saved["fingerprint"] != fingerprint:
                        return self.error(409, "idempotency_key_reuse", "同一个 Idempotency-Key 不能用于不同的请求")
                    if saved and saved.get("state") == "in_flight":
                        return self.error(409, "request_in_progress", "相同请求仍在处理，稍后重试", retryable=True)
                    if saved:
                        return self.send(saved["status"], saved["body"], extra={"Idempotent-Replay": "true"})
                    store.put("idempotency", {"id": key, "fingerprint": fingerprint, "state": "in_flight", "created_at": now()})
            status, body = self.dispatch_post(raw)
            if key:
                with idempotency_lock:
                    if 200 <= status < 300:
                        store.put("idempotency", {"id": key, "fingerprint": fingerprint, "state": "done", "status": status, "body": body, "created_at": now()})
                        store.prune("idempotency", IDEMPOTENT_LIMIT)
                    else:  # a failed attempt must stay retryable under the same key
                        with store.connect() as db:
                            db.execute("DELETE FROM records WHERE kind='idempotency' AND id=?", (key,))
            return self.send(status, body)

        def dispatch_post(self, raw):
            """Run the route and return (status, body). Never raises: an unexpected fault is a 500, not a dropped connection."""
            captured = {}
            original = self.send

            def capture(code, data, *args, **kwargs):
                captured["value"] = (code, data)

            self.send = capture
            try:
                self.route_post(raw)
            except ApiError as exc:
                captured["value"] = (exc.status, {"error": str(exc), "detail": {"code": exc.code, "message": str(exc), "retryable": exc.retryable,
                                                                                   "request_id": "req-" + secrets.token_hex(4)}})
            except (ValueError, TypeError, json.JSONDecodeError) as exc:
                captured["value"] = (400, {"error": str(exc), "detail": {"code": "bad_request", "message": str(exc), "retryable": False,
                                                                           "request_id": "req-" + secrets.token_hex(4)}})
            except Exception as exc:  # noqa: BLE001 - last line of defence for the HTTP layer
                request_id = "req-" + secrets.token_hex(4)
                self.log_error("unhandled %s in POST %s [%s]", type(exc).__name__, self.path, request_id)
                captured["value"] = (500, {"error": "服务内部错误", "detail": {"code": "internal_error", "message": "服务内部错误",
                                                                              "retryable": False, "request_id": request_id}})
            finally:
                self.send = original
            return captured.get("value", (500, {"error": "路由未返回结果"}))

        def route_post(self, raw):
            body = json.loads(raw or b"{}")
            if not isinstance(body, dict):
                raise ValueError("请求必须是 JSON 对象")
            path = urlsplit(self.path).path
            if path == "/api/sweeps":
                return self.send(202, sweeps.start(body.get("repeats", 3), body.get("rounds", 2)))
            if path.startswith("/api/sweeps/") and path.endswith("/cancel"):
                return self.send(200, sweeps.cancel(path.strip("/").split("/")[2]))
            if path == '/api/automation/setup':
                if any(type(body.get(k,False)) is not bool for k in ['install_missing','sync_knowledge']):
                    raise ValueError('Setup flags must be boolean')
                return self.send(202,automation.setup(body.get('install_missing',False),body.get('sync_knowledge',False)))
            if path == '/api/automation/sessions':
                return self.send(202,automation.start(body))
            if path.startswith('/api/automation/') and path.endswith('/cancel'):
                return self.send(200,automation.cancel(path.strip('/').split('/')[2]))
            if path.startswith('/api/experience/') and path.endswith('/review'):
                return self.send(200,automation.review(path.strip('/').split('/')[2],body.get('status'),body.get('note','')))
            if path == "/api/assets/download":
                return self.send(202, runner.assets.download(body.get("preset", "qwen25-05b"), body.get("endpoint", "mirror")))
            if path == "/api/assets/register":
                return self.send(202, runner.assets.register(body))
            if path == "/api/discovery/scan":
                return self.send(202, research.start_scan())
            if path == "/api/discovery/settings":
                research.configure(body)
                return self.send(200, research.rescreen())
            if path == "/api/knowledge/sync":
                return self.send(202, research.sync_knowledge())
            if path.startswith("/api/candidates/") and path.endswith("/plan"):
                candidate = store.get("candidate", path.strip("/").split("/")[2])
                if not candidate:
                    raise ValueError("候选不存在")
                return self.send(201, runner.submit({"mode": "codex", "method": "research", "candidate_id": candidate["id"],
                                                    "title": "迁移规划 · "+candidate["title"][:85],
                                                    "objective": "分析公开候选的沐曦少卡迁移："+candidate["url"]}))
            if path.startswith("/api/candidates/") and path.endswith("/propose"):
                candidate = store.get("candidate", path.strip("/").split("/")[2])
                if not candidate:
                    raise ValueError("候选不存在")
                if "算子优化" not in candidate.get("screening", {}).get("categories", []):
                    raise ValueError("当前受限执行适配器仅支持算子方向")
                return self.send(201, runner.submit({"mode": "agent_rmsnorm", "method": "rmsnorm",
                    "candidate_id": candidate["id"], "title": "RMSNorm 迁移实验提案 · "+candidate["title"][:75],
                    "objective": "参考关联项目和 Macawiki，提出 RMSNorm 有限参数实验；不等于完整项目移植。"}))
            if path.startswith("/api/candidates/") and path.endswith("/evaluate"):
                candidate = store.get("candidate", path.strip("/").split("/")[2])
                if not candidate:
                    raise ValueError("候选不存在")
                if not candidate.get("agent_proposal"):
                    raise ValueError("请先完成 GPT-6.1 结构化迁移规划")
                return self.send(201, runner.submit({"mode": "gpu_candidate", "method": "rmsnorm",
                                                    "candidate_id": candidate["id"],
                                                    "title": "C500 候选评测 · "+candidate["title"][:85],
                                                    "objective": "独立评测控制器生成的有限 Triton 候选；不代表完整上游迁移"}))
            if path.startswith("/api/candidates/") and path.endswith("/autoresearch"):
                return self.send(202, laboratory.start(path.strip("/").split("/")[2], body.get("iterations",3)))
            if path.startswith("/api/loops/") and path.endswith("/cancel"):
                return self.send(200, laboratory.cancel(path.strip("/").split("/")[2]))
            if path == "/api/runs":
                return self.send(201, runner.submit(body))
            if path == "/api/environment/refresh":
                threading.Thread(target=runner.probe_environment, daemon=True).start()
                return self.send(202, {"ok": True})
            parts = path.strip("/").split("/")
            if len(parts) == 4 and parts[:2] == ["api", "runs"] and parts[3] == "cancel":
                return self.send(200, runner.cancel(parts[2]))
            if len(parts) == 4 and parts[:2] == ["api", "proposals"] and parts[3] == "retry":
                return self.send(201, runner.retry_proposal(parts[2]))
            if len(parts) == 4 and parts[:2] == ["api", "proposals"] and parts[3] == "revise":
                return self.send(200, runner.revise_proposal(parts[2], body.get("hypothesis", "")))
            return self.send(404, {"error": "接口不存在"})
    return Handler


class Server(ThreadingHTTPServer):
    request_queue_size = 64
    daemon_threads = True


def load_token(path):
    """Create the write token on first start with owner-only permissions; it is never printed or logged."""
    path = Path(path)
    if not path.exists():
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as handle:
            handle.write(secrets.token_urlsafe(32) + "\n")
    path.chmod(0o600)
    value = path.read_text().strip()
    if len(value) < 20:
        raise SystemExit(f"{path} 中的令牌太短（至少 20 个字符）；删除该文件后重启会重新生成")
    return value


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--runtime", type=Path, default=ROOT/"runtime")
    parser.add_argument("--token-file", type=Path, default=None, help="写操作令牌文件，默认 <runtime>/access-token（0600，首次启动生成）")
    parser.add_argument("--no-token", action="store_true", help="关闭写令牌（仅限回环地址上的开发）")
    parser.add_argument("--allow-host", action="append", default=[], help="额外允许的 Host 头名称，可重复")
    args = parser.parse_args()
    loopback = args.host in ("127.0.0.1", "localhost", "::1")
    if args.no_token and not loopback:
        raise SystemExit("--no-token 只能与回环地址一起使用；绑定 " + args.host + " 时必须启用写令牌")
    args.runtime.mkdir(parents=True, exist_ok=True)
    token = None if args.no_token else load_token(args.token_file or args.runtime/"access-token")
    allowed = LOOPBACK_NAMES | {h.lower() for h in args.allow_host}
    store = Store(args.runtime/"mxpilot.sqlite3")
    runner = Runner(ROOT, store, args.runtime)
    migrate(store, args.runtime)
    server = Server((args.host, args.port), make_handler(store, runner, token, allowed))
    runner.research.start_scheduler()
    mode = "写操作需要令牌" if token else "写令牌已关闭"
    print(f"MXPilot listening on http://{args.host}:{args.port} · {mode} · Host 允许 {sorted(allowed)}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
