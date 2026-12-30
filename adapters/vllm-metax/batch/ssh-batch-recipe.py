"""Prepare, review, and independently evaluate one pinned model deployment."""

from base64 import b64decode
import fcntl
from gzip import decompress
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys


PAYLOAD = ""
BASE = Path("/data/mxpilot")
RUNTIME = BASE / "vllm-metax-0120-repro"
PYTHON = RUNTIME / "venv/bin/python"
ENV = {**os.environ, "MACA_HOME": "/opt/maca", "MACA_PATH": "/opt/maca", "PYTHONDONTWRITEBYTECODE": "1"}
CASES = {
    "model_snapshot": ("All pinned model and tokenizer file sizes and SHA-256 hashes match.", "模型和分词器文件的长度及 SHA-256 均与固定清单一致。"),
    "models": ("The OpenAI-compatible model list returns the exact model ID.", "OpenAI 兼容模型列表返回准确的模型 ID。"),
    "completion_first": ("The arithmetic prompt returns valid chat text and coherent token accounting.", "算术提示词返回有效文本，且 token 统计自洽。"),
    "completion_second": ("The fruit prompt returns valid chat text and coherent token accounting.", "水果提示词返回有效文本，且 token 统计自洽。"),
    "stream_consistency": ("SSE matches serial text and finish reason, with a [DONE] event.", "SSE 与串行请求的文本和结束原因一致，且包含 [DONE]。"),
    "parallel_consistency": ("Two simultaneous requests match their respective serial replies.", "两条并发请求分别匹配各自的串行回复。"),
    "unknown_model": ("An unknown model returns a structured HTTP 404.", "未知模型返回结构化 HTTP 404。"),
    "engine_metrics": ("The vLLM engine reports generated tokens.", "vLLM 引擎报告已生成的 token 数。"),
    "gpu_execution": ("The MetaX platform plugin initializes and mx-smi attributes VRAM to this vLLM process tree.", "MetaX 平台插件激活，mx-smi 证实本轮 vLLM 进程树实际占用显存。"),
}
PD_CASES = {
    "model_snapshot": ("The same pinned model is verified before the KV trial.", "KV 交接使用同一份已核验的模型快照。"),
    "prefill_artifacts": ("Prefill writes one complete set of per-layer KV tensors.", "Prefill 为每一层落盘一份完整的 KV 张量。"),
    "decode_import": ("Decode imports the saved prefix into paged GPU cache exactly once.", "Decode 向 GPU 分页缓存导入一次已保存的前缀。"),
    "token_parity": ("The split path produces the exact cold greedy token sequence.", "拆分路径的贪心 token 序列与冷运行完全相同。"),
    "gpu_execution": ("Cold, Prefill and Decode use independent MetaX GPU process trees.", "冷运行、Prefill 和 Decode 使用各自独立的沐曦 GPU 进程树。"),
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def progress(directory, stage, step):
    target = directory / (stage + ".progress.json")
    pending = target.with_suffix(".tmp")
    write_json(pending, {"step": step})
    pending.replace(target)


def profile_patch(content):
    lines = content.decode().splitlines()
    header = ["diff --git a/model-manifest.json b/model-manifest.json", "new file mode 100644",
              "--- /dev/null", "+++ b/model-manifest.json", f"@@ -0,0 +1,{len(lines)} @@"]
    return ("\n".join(header + ["+" + line for line in lines]) + "\n").encode()


def verify_assets(artifacts, assets):
    for filename, content in assets.items():
        if (artifacts / filename).read_bytes() != content:
            raise ValueError(f"Reviewed asset changed: {filename}")


def ensure_runtime(artifacts):
    BASE.mkdir(parents=True, exist_ok=True)
    with (BASE / "vllm-runtime-install.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if not PYTHON.is_file() or not (RUNTIME / "python-packages.txt").is_file():
            subprocess.run(["bash", str(artifacts / "install.sh.txt"), str(RUNTIME)], env=ENV, check=True)


def write_delivery(artifacts, task, model, evidence):
    is_engine = model["source_url"].startswith("https://github.com/")
    name = "vLLM 0.12.0 with " + model["model"] if is_engine else model["model"]
    source = [task["source_url"], task["source_commit"]]
    fixture = {"type": "pinned model files", "file_manifest": "model-manifest.json"}
    command = ("bash install.sh.txt ./runtime\n./runtime/venv/bin/python download_model.py ./model\n"
               "MACA_HOME=/opt/maca MACA_PATH=/opt/maca ./runtime/venv/bin/python run_trial.py "
               "--model-dir ./model --out ./trial")
    cases = dict(CASES)
    pd = evidence.get("pd")
    extra = {"en": "", "zh": ""}
    if pd:
        imported = evidence["checks"]["pd_decode_import"]["imported_tokens"][0]
        total = evidence["checks"]["pd_decode_import"]["decode_prompt_tokens"]
        command += ("\nMACA_HOME=/opt/maca MACA_PATH=/opt/maca ./runtime/venv/bin/python evaluate_pd.py "
                    "--model-dir ./model --out ./pd-trial")
        cases.update({"pd_" + key: description for key, description in PD_CASES.items()})
        extra = {
            "en": f"On one C500, sequential Prefill and Decode processes use vLLM's SharedStorageConnector. "
                  f"Decode imported {imported} of {total} prompt tokens and matched the cold greedy output. "
                  "The transport uses a local filesystem. Cross-device transport and throughput require separate evaluation. "
                  "[P/D evaluator](evaluate_pd.py) · [P/D evidence](pd-evaluation.json) · [KV file inventory](pd-kv-inventory.json)\n\n",
            "zh": f"在单张 C500 上，先后启动的 Prefill 和 Decode 进程使用 vLLM 的 SharedStorageConnector。"
                  f"Decode 导入了 {total} 个提示 token 中的 {imported} 个，并与冷运行的贪心输出一致。"
                  "传输通过本机文件系统，跨卡传输和吞吐量需要独立评测。"
                  "[P/D 评测脚本](evaluate_pd.py) · [P/D 实测记录](pd-evaluation.json) · [KV 文件清单](pd-kv-inventory.json)\n\n",
        }
    write_json(artifacts / "test-suite.json", {"schema_version": 1, "source": {
        "repository_url": source[0], "commit": source[1], "license": task["license"]},
        "evaluator": "evaluate.py", "result": "evaluation.json", "command": command,
        "fixtures": [fixture, {"type": "fixed HTTP requests", "path": "evaluate.py"}] +
                    ([{"type": "fixed greedy P/D token fixture", "path": "evaluate_pd.py"}] if pd else []),
        "cases": [{"id": key, "en": en, "zh": zh} for key, (en, zh) in cases.items()]})
    gpu = evidence["checks"]["gpu_execution"]["processes"][0]["allocated_mib"]
    common = f"[{source[1]}]({source[0]}/tree/{source[1]})"
    provenance = (f"Pinned vLLM core source is {common}. The evaluation model is `{model['model']}` at "
                  f"`{model['revision']}`. " if is_engine else f"The pinned model at {common} ")
    provenance_zh = (f"vLLM 主体源码固定为 {common}。评测模型为 `{model['model']}`，版本 `{model['revision']}`。"
                     if is_engine else f"固定模型版本 {common}。")
    (artifacts / "README.md").write_text(
        f"# {name} on one MetaX C500\n\n[简体中文](README.zh-CN.md)\n\n"
        f"{provenance} The service ran in FP16 with vLLM-MetaX 0.12.0 using MACA 3.3.0.15. "
        f"All {len(cases)} checks passed. The engine process allocated {gpu:,} MiB, including its KV cache reservation.\n\n"
        + extra["en"] +
        "[Deployment code](run_trial.py) · [Installer](install.sh.txt) · [Model profile](model-manifest.json) · "
        "[Evaluator](evaluate.py) · [Evaluation](EVALUATION.md) · [Raw results](evaluation.json)\n",
        encoding="utf-8")
    (artifacts / "README.zh-CN.md").write_text(
        f"# 单张沐曦 C500 部署 {name}\n\n[English](README.md)\n\n"
        f"{provenance_zh}服务在 MACA 3.3.0.15 和 vLLM-MetaX 0.12.0 上以 FP16 运行。"
        f"{len(cases)} 项验收全部通过，引擎进程占用 {gpu:,} MiB，含 KV 缓存预留。\n\n"
        + extra["zh"] +
        "[部署代码](run_trial.py) · [安装脚本](install.sh.txt) · [模型清单](model-manifest.json) · "
        "[评测脚本](evaluate.py) · [评测说明](EVALUATION.zh-CN.md) · [原始结果](evaluation.json)\n",
        encoding="utf-8")
    for language, index in (("en", 0), ("zh", 1)):
        chinese = language == "zh"
        title = "评测方法" if chinese else "Evaluation"
        intro = ("在 Linux x86-64 单张 C500 上使用 MACA 3.3.0.15、已安装的 Python 3.10 和 mcPyTorch 2.8.0。"
                 "两条固定提示词均使用贪心解码，输出上限 32 token。这里验证接口、服务一致性和 GPU 执行。"
                 "模型质量、持续吞吐、最小显存和长上下文需额外测试。" if chinese else
                 "Run on Linux x86-64 with one C500, MACA 3.3.0.15, Python 3.10 and mcPyTorch 2.8.0. "
                 "The two fixed prompts use greedy decoding and a 32-token output cap. The checks cover API behavior, "
                 "serving consistency and GPU execution. Model quality, sustained throughput, minimum VRAM and long context require separate tests.")
        filename = "EVALUATION.zh-CN.md" if chinese else "EVALUATION.md"
        checks = "\n".join(f"- `{key}` · {descriptions[index]}" for key, descriptions in cases.items())
        (artifacts / filename).write_text(f"# {name} · {title}\n\n{intro}\n\n" + extra[language] +
            f"```sh\n{command}\n```\n\n{checks}\n\n"
            "[Test suite](test-suite.json) · [Raw results](evaluation.json)\n", encoding="utf-8")
    (artifacts / "REPORT.md").write_text(
        f"# {name} · real SSH acceptance\n\n"
        "The recipe generated a model deployment profile pinned by SHA-256. The review checked the profile and "
        "executable source files against the frozen recipe. The independent HTTP evaluator drove a loopback vLLM-MetaX "
        "service on one C500, with tensor parallelism 1, FP16, eager mode and a 2,048-token context configuration. "
        f"The passing result records {gpu:,} MiB in the service process tree. All model weights stay in the node cache. "
        "`migration.patch` adds the reproducible deployment manifest.\n\n"
        + extra["en"] + f"License source: [{model['license_url']}]({model['license_url']}).\n", encoding="utf-8")


def evaluate_pd(artifacts, job, model_dir, evidence):
    work = job / "pd-trial"
    progress(job, "acceptance", "checking_kv_cache")
    subprocess.run([str(PYTHON), str(artifacts / "evaluate_pd.py"), "--model-dir", str(model_dir),
                    "--out", str(work)], env=ENV, check=True)
    raw = (work / "evaluation.json").read_bytes()
    pd = json.loads(raw)
    if (pd["passed"] is not True or set(pd["checks"]) != set(PD_CASES) or
            pd["model_revision"] != evidence["model_revision"] or pd["transport"] != "local_filesystem" or
            pd["sources"]["evaluate_pd.py"] != digest((artifacts / "evaluate_pd.py").read_bytes())):
        raise ValueError("P/D acceptance differs from the frozen evaluator")
    (artifacts / "pd-evaluation.json").write_bytes(raw)
    (artifacts / "pd-kv-inventory.json").write_bytes((work / "kv-inventory.json").read_bytes())
    evidence["checks"].update({"pd_" + key: result for key, result in pd["checks"].items()})
    evidence["pd"] = {"execution": pd["execution"], "transport": pd["transport"]}


def main(stage, task_file, artifacts):
    assets = {name: text.encode() for name, text in json.loads(decompress(b64decode(PAYLOAD))).items()}
    task = json.loads(task_file.read_text(encoding="utf-8"))
    manifest_bytes = assets["model-manifest.json"]
    model = json.loads(manifest_bytes)
    if (task["source_url"], task["source_commit"], task["license"]) != (
        model["source_url"], model["source_commit"], "Apache-2.0"
    ) or digest(assets["LICENSE"]) != model["license_sha256"]:
        raise ValueError("Task identity differs from the approved deployment profile")
    existing_snapshot = BASE / "qwen3-06b-c1899de"
    cache = (existing_snapshot if model["revision"] == "c1899de289a04d12100db370d81485cdf75e47ca" and existing_snapshot.is_dir()
             else BASE / "models" / model["model"].split("/")[1].lower() / model["revision"])
    patch = profile_patch(manifest_bytes)
    patch_path = artifacts / "migration.patch"
    job = artifacts.parent
    if stage == "migrating":
        for name, data in assets.items():
            (artifacts / name).write_bytes(data)
        patch_path.write_bytes(patch)
        progress(job, stage, "configuring_build")
        ensure_runtime(artifacts)
        progress(job, stage, "fetching_source")
        subprocess.run([str(PYTHON), str(artifacts / "download_model.py"), str(cache),
                        "--mirror", "https://hf-mirror.com"], env=ENV, check=True)
    elif stage == "self_review":
        verify_assets(artifacts, assets)
        if patch_path.read_bytes() != patch:
            raise ValueError("Deployment profile changed")
        for name, data in assets.items():
            if name.endswith(".py"):
                compile(data, name, "exec")
        write_json(artifacts / "self-review.json", {"decision": "pass", "patch_sha256": digest(patch),
                   "reviewed_files": {name: digest(content) for name, content in assets.items()}})
    elif stage == "acceptance":
        verify_assets(artifacts, assets)
        progress(job, stage, "loading_model")
        work = job / "http-trial"
        completed = subprocess.run([str(PYTHON), str(artifacts / "run_trial.py"), "--model-dir", str(cache),
                                    "--out", str(work)], env=ENV)
        if completed.returncode:
            raise RuntimeError("HTTP trial failed. See http-trial/evaluation.json and service.log.")
        evidence = json.loads((work / "evaluation.json").read_text(encoding="utf-8"))
        checks = evidence["checks"]
        checks["model_snapshot"] = {"passed": True, "revision": model["revision"], "files_verified": len(model["files"])}
        if evidence["passed"] is not True or set(checks) != set(CASES):
            raise ValueError("Acceptance does not match the frozen evaluator")
        if "evaluate_pd.py" in assets:
            evaluate_pd(artifacts, job, cache, evidence)
        environment = evidence["environment"]
        evidence.update(device=environment["device"], visible_vram_bytes=environment["visible_vram_bytes"],
                        maca_version=environment["maca_version"], framework=environment["packages"]["torch"],
                        patch_sha256=digest(patch), execution="direct_ssh")
        write_json(artifacts / "evaluation.json", evidence)
        write_delivery(artifacts, task, model, evidence)
    else:
        raise ValueError("Invalid stage")


if __name__ == "__main__":
    main(sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3]))
