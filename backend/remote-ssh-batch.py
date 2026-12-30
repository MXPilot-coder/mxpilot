"""Fixed SSH batch protocol. The authorized recipe and environment live on the node."""

from datetime import datetime, timezone
from base64 import b64decode
import fcntl
import gzip
import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import re
import signal
import stat
import subprocess
import sys
import time


BASE = Path.home() / ".local/share/mxpilot"
JOBS = BASE / "ssh-batches"
JOB_ID = re.compile(r"ssh_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\Z")
FILES = {
    "migration.patch": "source_diff",
    "self-review.json": "report",
    "evaluation.json": "correctness_report",
    "REPORT.md": "report",
    "maca-experience.json": "report",
    "evaluate.py": "source_code",
    "LICENSE": "license",
    "README.md": "documentation",
    "README.zh-CN.md": "documentation",
    "EVALUATION.md": "documentation",
    "EVALUATION.zh-CN.md": "documentation",
    "test-suite.json": "manifest",
}
SOURCE_FILES = {
    "ggml/src/ggml-blas/CMakeLists.txt": "environment",
    "ggml/src/ggml-blas/ggml-blas.cpp": "source_code",
    "ggml/src/ggml-blas/ggml-blas-maca.h": "source_code",
    "nanochat/gpt.py": "source_code",
    "nanochat/tokenizer.py": "source_code",
    "model-manifest.json": "manifest",
    "install.sh.txt": "environment",
    "download_model.py": "source_code",
    "run_trial.py": "source_code",
    "serve.py": "source_code",
    "evaluate_structured.py": "source_code",
    "evaluate_harness.py": "source_code",
    "install-decode.sh.txt": "environment",
    "install-harness.sh.txt": "environment",
    "evaluate_pd.py": "source_code",
    "pd-evaluation.json": "report",
    "pd-kv-inventory.json": "report",
    "python-packages.json": "environment",
    "python/sglang/srt/batch_invariant_ops/batch_invariant_ops.py": "source_code",
    "python/sglang/srt/layers/deep_gemm_wrapper/entrypoint.py": "source_code",
    "python/sglang/srt/layers/torchao_utils.py": "source_code",
}
STEPS = {"fetching_source", "configuring_build", "compiling", "loading_model",
         "checking_cpu_gpu", "checking_kv_cache", "checking_http", "agent_running"}


class JobError(Exception):
    pass


def sha(data):
    return hashlib.sha256(data).hexdigest()


def atomic(file, value):
    temporary = file.with_name(file.name + ".tmp")
    with temporary.open("x", encoding="utf-8") as output:
        json.dump(value, output, ensure_ascii=True)
        output.flush()
        os.fsync(output.fileno())
    temporary.replace(file)


def bounded_file(file, limit):
    with os.fdopen(os.open(file, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
            raise JobError("INVALID_ARTIFACT")
        data = stream.read(limit + 1)
    if not data or len(data) > limit:
        raise JobError("ARTIFACT_SIZE_INVALID")
    return data


def read_json(file, limit=65536):
    return json.loads(bounded_file(file, limit))


def status(job, stage, **fields):
    previous = read_json(job / "status.json") if (job / "status.json").exists() else {}
    events = previous.get("events", [])
    timestamp = datetime.now(timezone.utc).isoformat()
    if previous.get("stage") != stage:
        events.append({"stage":stage, "at":timestamp})
    atomic(job / "status.json", {
        "id": job.name, "stage": stage, "updated_at": timestamp, "events":events[-12:], **fields,
    })


def public_status(job):
    receipt = read_json(job / "status.json")
    stage = receipt.get("stage")
    if stage not in ("migrating", "self_review", "acceptance"):
        return receipt
    progress = job / (stage + ".progress.json")
    try:
        value = read_json(progress, 2048)
        step = value.get("step")
        if isinstance(step, str) and step in STEPS:
            receipt["progress"] = {"step":step}
    except (OSError, ValueError, AttributeError, JobError):
        pass
    return receipt


def run_stage(job, stage, limit):
    status(job, stage)
    with (job / (stage + ".log")).open("xb") as output:
        process = subprocess.Popen(
            [sys.executable, "-I", str(job / "recipe.py"), stage, str(job / "task.json"), str(job / "artifacts")],
            cwd=job, stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT, start_new_session=True,
            env={**os.environ, "PYTHONUNBUFFERED":"1"},
        )
        deadline = time.monotonic() + limit
        while process.poll() is None:
            try:
                process.wait(timeout=max(0.1, min(30, deadline - time.monotonic())))
            except subprocess.TimeoutExpired:
                if time.monotonic() >= deadline:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait()
                    raise JobError("STAGE_TIMEOUT")
                status(job, stage)
        if process.returncode != 0:
            raise JobError(stage.upper() + "_FAILED")


def passing_evaluation(value):
    checks = value.get("checks")
    return value.get("passed") is True and value.get("demo") is not True and value.get("synthetic") is not True and (
        isinstance(checks, dict) and len(checks) > 0 and
        all(isinstance(item, dict) and item.get("passed") is True for item in checks.values())
    )


def run_acceptance(job, deadline):
    with (JOBS / "gpu-acceptance.lock").open("a") as lock:
        next_update = 0
        while time.monotonic() < deadline:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                if time.monotonic() >= next_update:
                    status(job, "waiting_gpu")
                    next_update = time.monotonic() + 20
                time.sleep(min(1, max(0, deadline - time.monotonic())))
                continue
            run_stage(job, "acceptance", max(1, deadline - time.monotonic()))
            return
    raise JobError("GPU_WAIT_TIMEOUT")


def execute(job):
    task = read_json(job / "task.json")
    output = job / "artifacts"
    output.mkdir()
    limit = task["timeout_seconds"]
    deadline = time.monotonic() + limit
    try:
        run_stage(job, "migrating", limit)
        patch = bounded_file(output / "migration.patch", 240_000)
        fingerprint = sha(patch)
        run_stage(job, "self_review", max(1, deadline - time.monotonic()))
        review_bytes = bounded_file(output / "self-review.json", 32_768)
        review = json.loads(review_bytes)
        if review.get("decision") != "pass" or review.get("patch_sha256") != fingerprint:
            raise JobError("SELF_REVIEW_REJECTED")
        if sha(bounded_file(output / "migration.patch", 240_000)) != fingerprint:
            raise JobError("PATCH_CHANGED_DURING_REVIEW")
        if (output / "evaluation.json").exists():
            raise JobError("EVALUATION_ALREADY_EXISTS")
        run_acceptance(job, deadline)
        evaluation_bytes = bounded_file(output / "evaluation.json", 48_000)
        evidence = json.loads(evaluation_bytes)
        if not passing_evaluation(evidence) or evidence.get("patch_sha256") != fingerprint:
            raise JobError("ACCEPTANCE_FAILED")
        if (not isinstance(evidence.get("device"), str) or not isinstance(evidence.get("maca_version"), str) or
            type(evidence.get("visible_vram_bytes")) is not int or evidence["visible_vram_bytes"] < 1):
            raise JobError("GPU_EVIDENCE_REQUIRED")
        fixed = {"migration.patch": patch, "self-review.json":review_bytes, "evaluation.json":evaluation_bytes}
        files = []
        for filename, kind in {**FILES, **SOURCE_FILES}.items():
            try:
                content = bounded_file(output / filename, 240_000)
            except FileNotFoundError:
                if filename in {"REPORT.md", *fixed}:
                    raise JobError("MISSING_REQUIRED_ARTIFACT") from None
                continue
            if filename in fixed and content != fixed[filename]:
                raise JobError("ACCEPTED_ARTIFACT_CHANGED")
            files.append({"path":filename, "kind":kind, "content":content.decode("utf-8"),
                          "size_bytes":len(content), "sha256":sha(content)})
        manifest = {
            "schema_version":1, "run_id":task["id"],
            "source":{"repository_url":task["source_url"], "commit":task["source_commit"], "license":task["license"]},
            "evidence":{"execution":"direct_ssh", "status":"measured", "outcome":"passed",
                        "device":evidence["device"],"maca_version":evidence["maca_version"],
                        "framework_version":evidence.get("framework"),"recipe_sha256":task["recipe"]["sha256"],
                        "checks_passed":len(evidence["checks"])},
            "files":files,
        }
        if len(json.dumps(manifest, ensure_ascii=True)) > 1_000_000 or sum(row["size_bytes"] for row in files) > 480_000:
            raise JobError("BUNDLE_TOO_LARGE")
        atomic(job / "manifest.json", manifest)
        status(job, "passed")
    except (OSError, ValueError, AttributeError, JobError) as error:
        status(job, "failed", code=str(error) if isinstance(error, JobError) else "RUNNER_IO_OR_PROTOCOL_ERROR")


def submit(job, task):
    recipe = task.get("recipe", {})
    recipe_id = recipe.get("id", "")
    if not isinstance(recipe_id, str) or not re.fullmatch(r"[a-z][a-z0-9_-]{0,47}", recipe_id):
        raise ValueError
    source_pattern = (r"https://huggingface\.co/[\w.-]+/[\w.-]+" if recipe_id.startswith("vllm-model-")
                      else r"https://github\.com/[\w-]+/[\w.-]+")
    if (not re.fullmatch(source_pattern, task.get("source_url", "")) or
        not re.fullmatch(r"[a-f0-9]{40}", task.get("source_commit", "")) or
        not re.fullmatch(r"[a-f0-9]{64}", recipe.get("sha256", "")) or
        not isinstance(task.get("prompt"), str) or len(task["prompt"].encode()) > 15000 or
        type(task.get("timeout_seconds")) is not int or not 30 <= task["timeout_seconds"] <= 3600):
        raise ValueError
    JOBS.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (JOBS / "submit.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if job.exists():
            if task != read_json(job / "task.json"):
                return {"id":job.name, "stage":"failed", "code":"REMOTE_TASK_CONFLICT"}
            return public_status(job)
        try:
            data = bounded_file(BASE / "batch-recipes" / (recipe_id + ".py"), 128_000)
        except FileNotFoundError:
            return {"id":job.name, "stage":"failed", "code":"RECIPE_NOT_INSTALLED"}
        if sha(data) != recipe["sha256"]:
            return {"id":job.name, "stage":"failed", "code":"RECIPE_DIGEST_MISMATCH"}
        job.mkdir(mode=0o700)
        try:
            atomic(job / "task.json", task)
            (job / "recipe.py").write_bytes(data)
            runner = job / "runner.py"
            runner.write_text(sys.argv[1], encoding="utf-8", newline="\n")
            status(job, "queued")
            with (job / "runner.log").open("xb") as output:
                subprocess.Popen([sys.executable,"-I",str(runner),"run"], cwd=job,
                                 stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT,
                                 start_new_session=True,close_fds=True)
        except OSError:
            status(job, "failed", code="RUNNER_START_FAILED")
        return public_status(job)


def request(value):
    action = value.get("action")
    if action == "install_recipe":
        return install_recipe(value)
    task = value.get("task") if action == "submit" else value
    identifier = task.get("id")
    if not isinstance(identifier,str) or not JOB_ID.fullmatch(identifier):
        raise ValueError
    job = JOBS / identifier
    if action == "submit":
        return submit(job, task)
    if action == "status":
        try:
            return public_status(job)
        except FileNotFoundError:
            return {"id":identifier,"stage":"missing"}
    if action == "artifacts" and read_json(job / "status.json").get("stage") == "passed":
        return {"id":identifier,"manifest":read_json(job / "manifest.json",1_000_000)}
    raise ValueError


def install_recipe(value):
    recipe = value["recipe"]
    identifier, digest = recipe["id"], recipe["sha256"]
    match = re.fullmatch(r"(llama-cpp|whisper-cpp|vllm-model|vllm-engine|vllm-pd|sglang-engine|decode-engine)-([a-f0-9]{16})", identifier)
    if not match or not re.fullmatch(r"[a-f0-9]{64}", digest):
        raise ValueError
    if match[2] != digest[:16]:
        raise ValueError
    files = value["files"]
    bundled = match[1] in {"vllm-model", "vllm-engine", "vllm-pd", "sglang-engine", "decode-engine"}
    expected = {"recipe.py.gz"} if bundled else {"recipe.py", "migration.patch", "evaluate.py"}
    if set(files) != expected:
        raise ValueError
    decoded = {name:b64decode(data, validate=True) for name, data in files.items()}
    size_limit = 64_000 if bundled else 12_000
    if bundled:
        with gzip.GzipFile(fileobj=BytesIO(decoded.pop("recipe.py.gz"))) as stream:
            decoded["recipe.py"] = stream.read(size_limit + 1)
    if any(not data or len(data)>size_limit for data in decoded.values()) or sha(decoded["recipe.py"]) != digest:
        raise ValueError
    recipes = BASE / "batch-recipes"
    recipes.mkdir(parents=True, exist_ok=True, mode=0o700)
    assets = recipes / (identifier + "-assets")
    with (recipes / "install.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        targets = [("recipe.py", recipes / (identifier + ".py"))]
        if not bundled:
            assets.mkdir(exist_ok=True, mode=0o700)
            targets[:0] = [(name, assets / name) for name in ("migration.patch", "evaluate.py")]
        for name, target in targets:
            if target.exists():
                if bounded_file(target, size_limit) != decoded[name]:
                    raise JobError("RECIPE_INSTALL_CONFLICT")
                continue
            temporary = target.with_suffix(target.suffix + ".upload")
            try:
                with temporary.open("xb") as stream:
                    stream.write(decoded[name])
                    stream.flush()
                    os.fsync(stream.fileno())
                temporary.replace(target)
            finally:
                temporary.unlink(missing_ok=True)
    return {"id":identifier, "sha256":digest, "installed":True}


if __name__ == "__main__":
    os.umask(0o077)
    if sys.argv[1] == "run":
        execute(Path(__file__).resolve().parent)
    else:
        try:
            print(json.dumps(request(json.loads(sys.stdin.buffer.read(32768))), ensure_ascii=True))
        except (OSError, ValueError, KeyError, TypeError, AttributeError, JobError):
            print('{"error":"SSH_BATCH_REMOTE_ERROR"}')
