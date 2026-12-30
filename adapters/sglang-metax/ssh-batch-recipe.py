"""Rebuild a frozen SGLang-MetaX release, then invoke its independent evaluator."""

from base64 import b64decode
from gzip import decompress
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys


PAYLOAD = ""
SOURCE = "https://github.com/MetaX-MACA/sglang"
COMMIT = "0900c2e1cb5cea1ef75a3e8ed31c016a51830e5a"
FILES = (
    "python/sglang/srt/batch_invariant_ops/batch_invariant_ops.py",
    "python/sglang/srt/layers/deep_gemm_wrapper/entrypoint.py",
    "python/sglang/srt/layers/torchao_utils.py",
)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def progress(job, stage, step):
    file = job / (stage + ".progress.json")
    temporary = file.with_suffix(".tmp")
    write_json(temporary, {"step": step})
    temporary.replace(file)


def main(stage, task_file, artifacts):
    task = json.loads(task_file.read_text(encoding="utf-8"))
    if (task["source_url"], task["source_commit"], task["license"]) != (SOURCE, COMMIT, "Apache-2.0"):
        raise ValueError("Unexpected SGLang source identity")
    assets = {name: data.encode() for name, data in json.loads(decompress(b64decode(PAYLOAD))).items()}
    job = artifacts.parent
    runtime = job / "runtime"
    python = runtime / "venv/bin/python"
    source = runtime / ("sglang-" + COMMIT)
    snapshot = Path("/data/mxpilot/qwen3-06b-c1899de")
    if not snapshot.is_dir():
        snapshot = job / "qwen3-0.6b"
    patch_sha = sha(assets["migration.patch"])
    reviewed = {name: sha(data) for name, data in assets.items()}
    report = artifacts / "self-review.json"
    if stage == "migrating":
        for name, data in assets.items():
            (artifacts / name).write_bytes(data)
        progress(job, stage, "compiling")
        subprocess.run(["bash", str(artifacts / "install.sh.txt"), str(runtime)], check=True)
        if not snapshot.is_dir():
            progress(job, stage, "fetching_source")
            subprocess.run([str(python), str(artifacts / "download_model.py"), str(snapshot),
                            "--mirror", "https://hf-mirror.com"], check=True)
        for name in FILES:
            output = artifacts / name
            output.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source / name, output)
        shutil.copyfile(runtime / "packages.json", artifacts / "python-packages.json")
        return
    if any(sha((artifacts / name).read_bytes()) != digest for name, digest in reviewed.items()):
        raise ValueError("Bundled SGLang input changed")
    subprocess.run(["git", "-C", str(source), "apply", "-R", "--check", str(artifacts / "migration.patch")], check=True)
    for name in FILES:
        data = (artifacts / name).read_bytes()
        if data != (source / name).read_bytes():
            raise ValueError(f"Patched source differs from the build: {name}")
        compile(data, name, "exec")
        reviewed[name] = sha(data)
    reviewed["python-packages.json"] = sha((artifacts / "python-packages.json").read_bytes())
    if stage == "self_review":
        write_json(report, {"decision": "pass", "patch_sha256": patch_sha, "reviewed_files": reviewed})
    elif stage == "acceptance":
        if json.loads(report.read_text(encoding="utf-8"))["reviewed_files"] != reviewed:
            raise ValueError("Reviewed build changed before acceptance")
        progress(job, stage, "checking_http")
        output = job / "trial"
        subprocess.run([str(python), str(artifacts / "run_trial.py"), "--model-dir", str(snapshot), "--out", str(output),
                        "--deterministic"], check=True)
        result = json.loads((output / "evaluation.json").read_text(encoding="utf-8"))
        if result["passed"] is not True or result["deterministic_inference"] is not True:
            raise ValueError("Deterministic SGLang acceptance failed")
        result.update(execution="direct_ssh", patch_sha256=patch_sha)
        write_json(artifacts / "evaluation.json", result)
        worker = result["checks"]["gpu_execution"]["workers"][0]
        (artifacts / "REPORT.md").write_text(
            "# SGLang-MetaX · SSH clean rebuild\n\n"
            "The pinned release was patched and rebuilt in a fresh Python environment. The independent evaluator ran "
            "Qwen3-0.6B BF16 with Triton attention and deterministic inference on one C500. All nine checks passed. "
            f"The SGLang scheduler used {worker['allocated_mib']:,} MiB, including runtime reservations.\n\n"
            "本轮通过 SSH 在独立环境重新构建 SGLang-MetaX，使用固定 Qwen3-0.6B 在单张 C500 上完成九项实测。"
            "详细结果、计算环境和复跑命令见评测文档。\n", encoding="utf-8")
    else:
        raise ValueError("Unknown migration stage")


if __name__ == "__main__":
    main(sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3]))
