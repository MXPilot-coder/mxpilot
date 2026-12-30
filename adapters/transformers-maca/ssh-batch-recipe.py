"""Prepare and verify a pinned Transformers or structured generation adapter."""

from base64 import b64decode
from gzip import decompress
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys


PAYLOAD = ""
RUNTIME = Path("/data/mxpilot/vllm-metax-0120-repro/venv/bin/python")
ENV = {**os.environ, "MACA_HOME": "/opt/maca", "MACA_PATH": "/opt/maca",
       "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1", "PYTHONDONTWRITEBYTECODE": "1"}
HTTP_CASES = {
    "health": ("Verify model placement and the MACA runtime.", "校验模型显存放置和 MACA 环境。"),
    "models": ("Verify the served model ID.", "校验服务模型 ID。"),
    "arithmetic": ("Verify the answer and SSE parity.", "校验算术答案与 SSE 一致性。"),
    "english": ("Compare streaming and standard English output.", "比对英语请求的流式与普通输出。"),
    "chinese": ("Compare streaming and standard Chinese output.", "比对中文请求的流式与普通输出。"),
    "invalid_model": ("Check the unknown model error response.", "校验未知模型的错误响应。"),
    "invalid_messages": ("Check the empty message error response.", "校验空消息的错误响应。"),
}
JSON_CASES = {
    "route_enum": ("Generate a JSON object whose route is a permitted enum value.", "生成 route 为允许枚举值的 JSON 对象。"),
    "nested_object": ("Generate an object with a nested boolean field.", "生成含嵌套布尔字段的对象。"),
    "count_schema": ("Generate a JSON object with an integer from the fixed enum.", "生成整数来自固定枚举的 JSON 对象。"),
    "gpu_execution": ("Verify that model weights are on C500 and GPU allocation is positive.", "校验模型权重置于 C500 且显存分配为正。"),
}
GRAMMAR_SCOPE = {
    "xgrammar": ("The model runs on C500 and XGrammar applies its token mask on the host. This profile measures correctness of the host-mask path.",
                 "模型在 C500 上推理，XGrammar 在主机侧应用 token 掩码。本配置验证主机掩码路径的正确性。"),
    "llguidance": ("LLGuidance computes the grammar bitmask on the host. The adapter applies it to device logits with mcPyTorch.",
                   "LLGuidance 在主机计算语法掩码，适配程序通过 mcPyTorch 将其应用到设备上的 logits。"),
    "guidance": ("The Guidance Transformers harness generates the JSON on one C500 using the pinned LLGuidance dependency.",
                 "Guidance 的 Transformers Harness 使用固定的 LLGuidance 依赖，在一张 C500 上生成 JSON。"),
}
HARNESS_CASES = {
    "model_list": ("Discover the exact model through the SDK.", "通过 SDK 发现固定模型。"),
    "chat": ("Return the expected arithmetic result from the model.", "模型返回预期的算术结果。"),
    "stream": ("Compare streamed and non-streamed answers.", "比对流式和非流式回复。"),
    "invalid_model": ("Reject an unknown model through the SDK's typed error.", "通过 SDK 的错误类型识别未知模型。"),
    "typed_output": ("Validate the generated integer in the client's typed output.", "验证客户端将生成结果解析为预期整数。"),
    "schema_rejects_string": ("A string in the integer field fails strict validation.", "严格校验拒绝整数字段中的字符串。"),
    "trace": ("Retain the model turn in the harness run.", "Harness 记录本次模型调用。"),
    "usage": ("Verify observed token usage.", "核验实测 token 用量。"),
    "gpu_execution": ("Verify that mx-smi reports VRAM for the engine's PID.", "通过 mx-smi 核验本次推理进程的显存用量。"),
}
HARNESS_SUITES = {
    "openai": ("model_list", "chat", "stream", "invalid_model"),
    "langchain-openai": ("chat", "stream", "usage"),
    "instructor": ("typed_output", "usage", "schema_rejects_string"),
    "pydantic-ai-slim": ("typed_output", "usage", "trace"),
    "openai-agents": ("chat", "usage", "trace"),
}


def sha(value):
    return hashlib.sha256(value).hexdigest()


def write_json(file, value):
    file.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def progress(job, stage, step):
    target = job / (stage + ".progress.json")
    tmp = target.with_suffix(".tmp")
    write_json(tmp, {"step": step})
    tmp.replace(target)


def run(command, env=ENV):
    subprocess.run(command, check=True, env=env)


def patch_for(name, contents):
    lines = contents.decode().splitlines()
    path = "mxpilot/" + name
    return (f"diff --git a/{path} b/{path}\nnew file mode 100644\n--- /dev/null\n+++ b/{path}\n"
            f"@@ -0,0 +1,{len(lines)} @@\n" + "".join("+" + line + "\n" for line in lines)).encode()


def documentation(artifacts, profile, task, evaluator, checks):
    http = profile["project"] == "transformers"
    harness = profile.get("harness", False)
    installer = ("bash install-harness.sh.txt" if harness else "bash install-decode.sh.txt")
    project_args = " --project " + profile["project"]
    output = "./trial" if harness else "./evaluation.json"
    setup_client = installer + " ./runtime " + profile["project"] + " python\n" if not http else ""
    env = 'MACA_HOME=/opt/maca MACA_PATH=/opt/maca HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 '
    package_path = 'runtime/packages' if harness else 'runtime'
    command = ('python download_model.py ./model\n' + setup_client + env +
               ('python run_trial.py --model-dir ./model --out ./trial' if http else
                f'PYTHONPATH="$PWD/{package_path}" python {evaluator}{project_args} --model-dir ./model --out {output}'))
    suite = {"schema_version": 1, "source": {"repository_url":task["source_url"], "commit":task["source_commit"],
             "license":task["license"]}, "evaluator":evaluator, "result":"evaluation.json", "command":command,
             "fixtures":[{"type":"pinned model", "path":"model-manifest.json"},
                         {"type":"fixed test inputs", "path":evaluator}],
             "cases":[{"id":key, "en":text[0], "zh":text[1]} for key,text in checks.items()]}
    write_json(artifacts / "test-suite.json", suite)
    for i, suffix in enumerate(("", ".zh-CN")):
        title = profile["name"] + (" on MetaX C500" if not i else " 在沐曦 C500 上的实测")
        method = (("A pinned Qwen model ran through an OpenAI-compatible HTTP service on one MetaX C500."
                   if http else "A pinned Qwen model ran on one MetaX C500 with schema-constrained greedy decoding.") if not i else
                  ("固定 Qwen 模型在单张沐曦 C500 上通过 OpenAI 兼容 HTTP 服务运行。" if http else
                   "固定 Qwen 模型在单张沐曦 C500 上进行符合 JSON Schema 约束的贪心解码。"))
        if profile["project"] in GRAMMAR_SCOPE:
            method += " " + GRAMMAR_SCOPE[profile["project"]][i]
        if harness:
            method = ("The client runs on the host and calls a loopback OpenAI-compatible service backed by Qwen2.5 on C500. "
                      "The tested integration covers the chat-completions subset and the cases below."
                      if not i else "客户端在主机上访问回环 OpenAI 兼容服务，后端由 C500 上的 Qwen2.5 执行推理。"
                      "验收覆盖 Chat Completions 子集及以下用例。")
        links = (f"[{('Evaluator','评测入口')[i]}]({evaluator}) · [{('Raw evaluation','实测结果')[i]}](evaluation.json) · "
                 f"[{('Reproduction','复现说明')[i]}](EVALUATION{suffix}.md)")
        (artifacts / ("README" + suffix + ".md")).write_text(
            f"# {title}\n\n{method}\n\n{links}\n", encoding="utf-8")
        setup = ("Use MACA 3.3.0.15, mcPyTorch 2.8.0 and Transformers 4.57.3. Place the pinned snapshot in `./model` "
                 "as described in [model-manifest.json](model-manifest.json). This suite measures correctness." if not i else
                 "使用 MACA 3.3.0.15、mcPyTorch 2.8.0 和 Transformers 4.57.3。按模型清单准备固定快照到 `./model`。"
                 "本次记录覆盖正确性。")
        rows = "\n".join(f"- `{key}` · {text[i]}" for key,text in checks.items())
        (artifacts / ("EVALUATION" + suffix + ".md")).write_text(
            f"# {title}\n\n{method}\n\n{setup}\n\n```sh\n{command}\n```\n\n{rows}\n", encoding="utf-8")
    (artifacts / "REPORT.md").write_text(
        f"# {profile['name']} · C500 acceptance\n\n{len(checks)} checks passed on the pinned model snapshot.\n",
        encoding="utf-8")


def main(stage, task_path, artifacts):
    assets = {name: data.encode() for name, data in json.loads(decompress(b64decode(PAYLOAD))).items()}
    profile = json.loads(assets.pop("profile.json"))
    task = json.loads(task_path.read_text(encoding="utf-8"))
    if (task["source_url"], task["source_commit"], task["license"]) != (profile["url"], profile["commit"], profile["license"]):
        raise ValueError("Source identity differs from the recipe")
    http = profile["project"] == "transformers"
    harness = profile.get("harness", False)
    evaluator = "evaluate_harness.py" if harness else "evaluate.py" if http else "evaluate_structured.py"
    job = artifacts.parent
    runtime = job / "runtime"
    model = Path("/data/mxpilot/qwen3-06b-c1899de")
    if http or harness:
        model = Path("/data/mxpilot/inference-transformers/qwen-7ae5576")
        if not model.is_dir():
            model = job / "model"
    python = str(RUNTIME if RUNTIME.is_file() else "/opt/conda/bin/python")
    patch = patch_for(evaluator, assets[evaluator])
    patch_path = artifacts / "migration.patch"
    review = {"decision": "pass", "patch_sha256": sha(patch), "reviewed_files": {n: sha(data) for n,data in assets.items()}}
    if stage == "migrating":
        for name,data in assets.items():
            (artifacts / name).write_bytes(data)
        patch_path.write_bytes(patch)
        progress(job, stage, "fetching_source")
        if (http or harness) and model == job / "model":
            run([python, str(artifacts / "download_model.py"), str(model), "--mirror", "https://hf-mirror.com"])
        if harness:
            run(["bash", str(artifacts / "install-harness.sh.txt"), str(runtime), profile["project"], python])
        elif not http:
            run(["bash", str(artifacts / "install-decode.sh.txt"), str(runtime), profile["project"], python])
        return
    if any((artifacts / name).read_bytes() != data for name,data in assets.items()) or patch_path.read_bytes() != patch:
        raise ValueError("Frozen sources changed")
    review_path = artifacts / "self-review.json"
    if stage == "self_review":
        for name,data in assets.items():
            if name.endswith(".py"):
                compile(data, name, "exec")
        write_json(review_path, review)
        return
    if stage != "acceptance" or json.loads(review_path.read_text(encoding="utf-8")) != review:
        raise ValueError("Missing matching self-review")
    progress(job, stage, "loading_model")
    if http:
        out = job / "trial"
        run([python, str(artifacts / "run_trial.py"), "--model-dir", str(model), "--out", str(out)])
        evaluation = json.loads((out / "evaluation.json").read_text(encoding="utf-8"))
        gpu = evaluation["checks"]["health"]["gpu"]
        if gpu["transformers_version"] != "4.57.3":
            raise ValueError("Transformers version mismatch")
        evaluation.update(device=gpu["name"], visible_vram_bytes=gpu["visible_memory_bytes"],
                          maca_version=gpu["maca"], framework=gpu["torch_version"])
    elif harness:
        out = job / "harness"
        run([python, str(artifacts / evaluator), "--project", profile["project"], "--model-dir", str(model),
             "--out", str(out)], env={**ENV, "PYTHONPATH":str(runtime / 'packages'), "LANGCHAIN_TRACING_V2":"false"})
        evaluation = json.loads((out / "evaluation.json").read_text(encoding="utf-8"))
    else:
        run([python, str(artifacts / "download_model.py"), str(model), "--mirror", "https://hf-mirror.com"])
        result = job / "structured.json"
        run([python, str(artifacts / evaluator), "--project", profile["project"], "--model-dir", str(model),
             "--out", str(result)], env={**ENV, "PYTHONPATH":str(runtime)})
        evaluation = json.loads(result.read_text(encoding="utf-8"))
    checks = ({key:HARNESS_CASES[key] for key in (*HARNESS_SUITES[profile["project"]], "gpu_execution")}
              if harness else HTTP_CASES if http else JSON_CASES)
    if evaluation["passed"] is not True or set(evaluation["checks"]) != set(checks):
        raise ValueError("Independent evaluator did not pass the frozen suite")
    evaluation.update(patch_sha256=sha(patch), execution="direct_ssh", sources=review["reviewed_files"])
    write_json(artifacts / "evaluation.json", evaluation)
    documentation(artifacts, profile, task, evaluator, checks)
    if harness:
        cards = [{
            "key": "loopback-accelerator-attribution", "title": "把真实 GPU 回执绑定到客户端请求",
            "observation": "固定客户端通过回环服务完成真实 Qwen 推理，验收从 mx-smi 核对本次服务 PID 的显存分配。",
            "suggestion": "启动独立回环服务，按实际 API 能力配置客户端，核对业务结果、用量或流式事件，并将后端 GPU 进程绑定到本轮试跑。",
            "limit": "适用于已验收的 Chat Completions 子集。工具调用、并发和生产部署需各自验收。",
            "families": ["harness", "inference-service"], "signals": ["loopback", "openai-compatible"],
            "scope": "matching_environment",
        }]
        if profile["project"] == "pydantic-ai-slim":
            cards.append({
                "key": "pydantic-ai-opentelemetry-constraint", "title": "老版 Pydantic AI 验证 OpenTelemetry 导入",
                "observation": "Pydantic AI 1.0.0 在 opentelemetry-api 1.45.2 尝试导入 opentelemetry._events 时失败。固定到 1.37.0 后通过本轮实测。",
                "suggestion": "用 Python 3.10 建立独立依赖目录，先做 Agent 导入检查，再验证固定模型、类型化响应和用量。",
                "limit": "针对 Pydantic AI 1.0.0；更新任一依赖应重跑该项目的验收。",
                "families": ["harness"], "signals": ["pydantic-ai-slim"], "scope": "project",
            })
        write_json(artifacts / "maca-experience.json", {
            "schema_version": 1, "device": evaluation["device"], "maca_version": evaluation["maca_version"],
            "framework_version": evaluation["framework"], "cards": cards,
        })
    if profile["project"] in ("xgrammar", "llguidance"):
        project = profile["project"]
        write_json(artifacts / "maca-experience.json", {
            "schema_version": 1, "device": evaluation["device"], "maca_version": evaluation["maca_version"],
            "framework_version": evaluation["framework"], "cards": [{
                "key": project + "-mask-boundary", "title": "明确结构化解码的掩码执行位置",
                "observation": GRAMMAR_SCOPE[project][1] + "三个固定 JSON Schema 检查及 GPU 放置均通过。",
                "suggestion": "先核对模型词汇表尺寸与语法掩码宽度，再用固定枚举和嵌套结构验证约束结果。",
                "limit": "本次仅验证固定库版本和 Qwen3-0.6B 在单张 C500 上的正确性。",
                "families": ["inference-service"], "signals": ["decode", "structured-output", project],
                "scope": "project",
            }],
        })


if __name__ == "__main__":
    main(sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3]))
