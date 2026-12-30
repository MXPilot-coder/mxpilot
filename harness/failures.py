"""Anchored failure classification and requested-model health. Pure rules, no evaluator side effects."""
import re

from .store import now

AGENT_MODES = ("codex", "agent_rmsnorm")


class ApiError(ValueError):
    """ValueError with a stable machine-readable code, so clients never have to parse the message."""
    status, code, retryable = 400, "bad_request", False

    def __init__(self, message, code=None, status=None, retryable=None):
        super().__init__(message)
        self.code = code or self.code
        self.status = status or self.status
        self.retryable = self.retryable if retryable is None else retryable


class Conflict(ApiError):
    status, code = 409, "conflict"
# Anchor on the HTTP status or the gateway's own wording. A bare "503" also matches numbers such as 0.05031.
GATEWAY = re.compile(r"(?:\bstatus\W{0,3}|error_status\W{0,4}|HTTP/\d(?:\.\d)?\s+)503\b|\b503\s+Service Unavailable\b|全部渠道", re.I)
INFRASTRUCTURE = {"model_gateway", "sandbox", "hardware", "interrupted", "evaluator_integrity"}
# Session stop reasons that describe the environment, not the migration.
INFRASTRUCTURE_REASONS = {"model_gateway", "authentication", "agent_timeout", "model_mismatch", "controller_changed",
                          "environment_changed", "tool_missing", "controller_restart"}


def is_gateway_failure(text):
    return bool(GATEWAY.search(str(text)))


def classify_error(text):
    text = str(text)
    if "EVALUATOR_INTEGRITY_FAILED" in text:
        return ("evaluator_integrity", "评测器文件在任务期间发生变化",
                "harness 文件在运行期间被修改或新增，结果已作废。空闲时一次性部署后重新提交；这不是迁移结论。")
    if "CORRECTNESS_FAILED" in text or "TOKEN_MISMATCH" in text:
        return ("correctness", "正确性门禁未通过", "冻结失败输入与 seed，定位数值或接受逻辑差异，修复后先运行回归，禁止登记 speedup。")
    if is_gateway_failure(text):
        return ("model_gateway", "模型网关拒绝请求 (503)",
                "gpt-6.1 请求被网关以 503 拒绝。先用网关的模型列表核对该 id 是否可路由（需要你本人用自己的 key 查询），"
                "不要静默替换模型；确认可用后，再用最小连接测试重新提交。")
    if re.search(r"bwrap|bubblewrap|namespace|Operation not permitted", text, re.I):
        return ("sandbox", "执行沙箱不可用", "检查主机 user namespace 与 Codex 沙箱支持；保持隔离边界，修复执行环境后重试。")
    if "METAX_UNAVAILABLE" in text:
        return ("hardware", "未检测到沐曦设备", "检查设备映射与 MACA runtime；重采集环境。CPU 演练只验证流程，不替代目标卡实测。")
    if "MISSING_API" in text or "ModuleNotFoundError" in text:
        return ("dependency", "依赖或接口缺失", "记录实际版本与缺失符号，核对匹配的 MACA 发布镜像，再执行最小 API 冒烟检查。")
    if "TIMEOUT" in text:
        return ("timeout", "任务超过时间预算", "区分首次编译、网络与执行耗时；缩小最小复现范围后重试，保持有限预算。")
    if "INTERRUPTED" in text:
        return ("interrupted", "执行被中断", "读取已持久化事件与产物，确认无残留进程，再提交一次明确的重试。")
    return ("execution", "执行过程出现错误", "保留 stderr 与命令摘要，构造最小复现；修复后由独立评测器重新验证。")


def domain_of(category):
    return "infrastructure" if category in INFRASTRUCTURE else "finding"


def session_failure_reason(error):
    """Stop reason for an automation session that raised; mirrors classify_error without the proposal wording."""
    error = str(error)
    if is_gateway_failure(error):
        return "model_gateway"
    for token, reason in [("AUTH_", "authentication"), ("TIMEOUT", "agent_timeout"), ("MODEL_MISMATCH", "model_mismatch"),
                          ("CONTROLLER_CHANGED", "controller_changed"), ("ENVIRONMENT_CHANGED", "environment_changed"),
                          ("TOOL_MISSING", "tool_missing")]:
        if token in error:
            return reason
    return "execution"


class ModelHealth:
    """Consecutive gateway rejections of the requested model id; success of any kind that proves routing resets it."""
    THRESHOLD = 3

    def __init__(self, store):
        self.store = store
        if not self.store.get("model-health", "gpt-6.1"):
            self.seed("gpt-6.1")

    def state(self, model):
        record = self.store.get("model-health", model) or {"id": model, "consecutive_failures": 0, "failures": 0, "successes": 0,
                                                            "last_success_at": None, "last_failure_at": None, "recent": []}
        return {**record, "threshold": self.THRESHOLD, "blocked": record["consecutive_failures"] >= self.THRESHOLD}

    def observe(self, model, outcome, ref=None, at=None):
        """outcome: 'ok' (the model answered, even with an unusable answer) or 'gateway' (rejected by the gateway)."""
        if outcome not in ("ok", "gateway"):
            return None
        with self.store.lock:
            record = self.state(model)
            record.pop("blocked"), record.pop("threshold")
            at = at or now()
            if outcome == "ok":
                record.update(consecutive_failures=0, successes=record["successes"] + 1, last_success_at=at)
            else:
                record.update(consecutive_failures=record["consecutive_failures"] + 1, failures=record["failures"] + 1, last_failure_at=at)
            record["recent"] = (record["recent"] + [{"at": at, "outcome": outcome, "ref": ref}])[-10:]
            self.store.put("model-health", record)
        return self.state(model)

    def require_usable(self, model):
        state = self.state(model)
        if state["blocked"]:
            raise Conflict(f"MODEL_ID_UNVERIFIED: {model} 已连续 {state['consecutive_failures']} 次被网关拒绝，且之后没有成功记录。"
                           "先核对网关模型列表是否包含该 id，或用「测试 GPT-6.1 连接」确认已恢复；系统不会自动更换模型。",
                           code="model_id_unverified")

    def seed(self, model):
        events = []
        for run in self.store.all("run"):
            if run.get("mode") not in AGENT_MODES or run.get("status") not in ("completed", "failed"):
                continue
            if run["status"] == "completed":
                events.append((run.get("finished_at") or run["created_at"], "ok", run["id"]))
            elif is_gateway_failure(run.get("error") or ""):
                events.append((run.get("finished_at") or run["created_at"], "gateway", run["id"]))
            elif "AGENT_SCHEMA" in (run.get("error") or ""):
                events.append((run.get("finished_at") or run["created_at"], "ok", run["id"]))
        for session in self.store.all("automation"):
            if session.get("stop_reason") == "model_gateway":
                events.append((session.get("finished_at") or session["created_at"], "gateway", session["id"]))
            elif session.get("status") == "completed" and session.get("mode") == "probe":
                events.append((session.get("finished_at") or session["created_at"], "ok", session["id"]))
        for at, outcome, ref in sorted(events):
            self.observe(model, outcome, ref, at)


def _signature(category, text):
    """Stable key: strip numbers, hex ids and request ids so repeats of one fault collapse into one incident."""
    head = re.sub(r"cf-ray:\s*\S+|[0-9a-f]{8,}|\d+", "#", str(text)[:400].lower())
    return category + ":" + re.sub(r"\s+", " ", head).strip()[:160]


def record_incident(store, category, title, ref, evidence):
    """Count an environment fault once instead of writing an RSI proposal per occurrence. Append-only counters."""
    import hashlib
    identity = "inc-" + hashlib.sha256(_signature(category, evidence).encode()).hexdigest()[:10]
    with store.lock:
        record = store.get("incident", identity) or {"id": identity, "category": category, "title": title, "domain": "infrastructure",
                                                     "count": 0, "refs": [], "first_seen_at": now(), "evidence": str(evidence)[-600:],
                                                     "created_at": now()}
        if ref not in record["refs"]:
            record["count"] += 1
            record["refs"] = (record["refs"] + [ref])[-20:]
        record["last_seen_at"] = now()
        store.put("incident", record)
    return record


def migrate(store, runtime):
    """Additive, idempotent. Tags existing proposals with a failure domain, folds repeated environment faults into
    incidents and derives telemetry for finished runs. Nothing is deleted; original proposal text and evidence stay."""
    from . import telemetry
    tagged = 0
    for proposal in store.all("proposal"):
        if proposal.get("domain"):
            continue
        category = proposal.get("category")
        if category == "execution" and "EVALUATOR_INTEGRITY_FAILED" in str(proposal.get("evidence", "")):
            category = "evaluator_integrity"
        domain = domain_of(category)
        store.update("proposal", proposal["id"], domain=domain, domain_category=category)
        if domain == "infrastructure":
            # The old classifier filed integrity failures under the generic "execution" title; name them for what they are.
            title = classify_error("EVALUATOR_INTEGRITY_FAILED")[1] if category == "evaluator_integrity" else proposal.get("title", category)
            record_incident(store, category, title, proposal.get("run_id"), str(proposal.get("evidence", ""))[-1500:])
        tagged += 1
    return {"proposals_tagged": tagged, "telemetry_created": telemetry.backfill(store, runtime)}
