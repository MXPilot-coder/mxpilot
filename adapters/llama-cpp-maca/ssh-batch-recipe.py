"""Build and independently evaluate the reviewed GGML MACA BLAS patch."""

import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys


ASSET_ROOT = Path.home() / ".local/share/mxpilot"
TOOL_CACHE = ASSET_ROOT / "trials/llama-b6000/tools"
PROJECTS = {
    "llama.cpp": {
        "commit": "4762ad7316dcdec20016ab5985fb46a27902204d",
        "cache": "llama-b6000", "target": "llama-server", "framework": "llama.cpp-b6000",
        "upstream_sha256": "06b6a3a1c2d12becc05d02c701274ab1f6d033399b4a20a166b919289e19233c",
        "model": "stories15M-q4_0.gguf", "model_repository": "ggml-org/models",
        "model_path": "tinyllamas/stories15M-q4_0.gguf",
        "model_revision": "499bc8821c6b12b4e53c5bffcb21ec206f212d81",
        "model_sha256": "66967fbece6dbe97886593fdbb73589584927e29119ec31f08090732d1861739",
        "evaluator_sha256": "30701f743644ff8e31852e7f78e7e3f1200fb1a3b6e9ed6ffb8b297eb895fb74",
        "build_flags": ["-DLLAMA_CURL=OFF", "-DLLAMA_BUILD_TESTS=OFF", "-DLLAMA_BUILD_EXAMPLES=OFF", "-DLLAMA_BUILD_SERVER=ON"],
    },
    "whisper.cpp": {
        "commit": "a8d002cfd879315632a579e73f0148d06959de36",
        "cache": "whisper-v176", "target": "whisper-cli", "framework": "whisper.cpp-v1.7.6",
        "upstream_sha256": "7b17da903114ed45d82f48c030e3be6a5a8a279f884b2f733706dbb4e832fb6b",
        "model": "ggml-tiny.en.bin", "model_repository": "ggerganov/whisper.cpp", "model_path": "ggml-tiny.en.bin",
        "model_revision": "5359861c739e955e79d9a303bcbc70fb988958b1",
        "model_sha256": "921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f",
        "evaluator_sha256": "2aaea6855513f9b0e8c3d4f4725ab55260064fe227dbce2f3f90484f6cdc12b8",
        "build_flags": ["-DWHISPER_BUILD_TESTS=OFF", "-DWHISPER_BUILD_EXAMPLES=ON", "-DWHISPER_SDL2=OFF"],
    },
}
PATCH_SHA = "4d37fd4e71752b3f4110b3ae90057eaabb4b6ec8b631af3a53207b49620a3cc8"
CHANGED = {"ggml/src/ggml-blas/CMakeLists.txt", "ggml/src/ggml-blas/ggml-blas.cpp", "ggml/src/ggml-blas/ggml-blas-maca.h"}


def checksum(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def asset(job, cache, name, url, expected):
    path = cache / name
    if path.is_file() and checksum(path) == expected:
        return path
    path = job / name
    subprocess.run(["curl", "--fail", "--silent", "--show-error", "--location", "--proto", "=https",
        "--max-time", "180", "--retry", "1", "--output", str(path), url], check=True)
    if checksum(path) != expected:
        raise ValueError("asset checksum mismatch: " + name)
    return path


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def cmake_binary(job):
    configured = shutil.which("cmake")
    if configured:
        return configured
    relative = "cmake/data/bin/cmake"
    cached = TOOL_CACHE / relative
    if cached.is_file():
        return str(cached)
    tools = job / "tools"
    subprocess.run([sys.executable, "-m", "pip", "--disable-pip-version-check", "install", "--target", str(tools),
                    "cmake==3.31.6"], check=True)
    return str(tools / relative)


def main(stage, task_file, artifacts):
    task = json.loads(task_file.read_text(encoding="utf-8"))
    name = task["source_url"].rsplit("/", 1)[-1]
    project = PROJECTS.get(name)
    if not project or (task["source_url"], task["source_commit"], task["license"]) != (
            "https://github.com/ggml-org/" + name, project["commit"], "MIT"):
        raise ValueError("upstream and license must match the reviewed preset")
    job = artifacts.parent
    cache = ASSET_ROOT / "trials" / project["cache"]
    source, build = job / "source", job / "build"
    patch = artifacts / "migration.patch"
    env = {**os.environ, "MACA_HOME": "/opt/maca", "MACA_PATH": "/opt/maca",
           "LD_LIBRARY_PATH": "/opt/maca/lib:/opt/maca/lib64" + (":" + os.environ["LD_LIBRARY_PATH"] if os.environ.get("LD_LIBRARY_PATH") else "")}

    def run(argv, **options):
        subprocess.run(argv, env=env, check=True, **options)

    def progress(step):
        target = job / (stage + ".progress.json")
        temporary = target.with_suffix(".tmp")
        write_json(temporary, {"step": step})
        temporary.replace(target)

    if stage == "migrating":
        progress("fetching_source")
        assets = ASSET_ROOT / "batch-recipes" / (task["recipe"]["id"] + "-assets")
        for filename, expected in [("migration.patch", PATCH_SHA), ("evaluate.py", project["evaluator_sha256"])]:
            data = (assets / filename).read_bytes()
            if hashlib.sha256(data).hexdigest() != expected:
                raise ValueError("reviewed asset checksum mismatch: " + filename)
            (artifacts / filename).write_bytes(data)
        source.mkdir()
        archive = asset(job, cache, "upstream.tar.gz", "https://codeload.github.com/ggml-org/" + name + "/tar.gz/" +
                        project["commit"], project["upstream_sha256"])
        run(["tar", "-xf", str(archive), "-C", str(source), "--strip-components=1"])
        run(["git", "apply", "--check", "--whitespace=error", str(patch)], cwd=source)
        run(["git", "apply", "--whitespace=error", str(patch)], cwd=source)
        shutil.copyfile(source / "LICENSE", artifacts / "LICENSE")
        progress("configuring_build")
        cmake = cmake_binary(job)
        ninja = shutil.which("ninja") or "/opt/conda/bin/ninja"
        run([cmake, "-G", "Ninja", "-S", str(source), "-B", str(build), "-DCMAKE_MAKE_PROGRAM=" + ninja,
             "-DCMAKE_BUILD_TYPE=Release", "-DGGML_BLAS=ON", "-DGGML_BLAS_VENDOR=MetaX", "-DGGML_NATIVE=OFF", "-DGGML_CPU_REPACK=OFF",
             *project["build_flags"]])
        progress("compiling")
        run([cmake, "--build", str(build), "--target", project["target"], "-j", "12"])
    elif stage == "self_review":
        text = patch.read_text(encoding="utf-8")
        targets = {line.split()[-1][2:] for line in text.splitlines() if line.startswith("diff --git a/")}
        if checksum(patch) != PATCH_SHA or targets != CHANGED:
            raise ValueError("unexpected patch contents")
        run(["git", "apply", "--reverse", "--check", str(patch)], cwd=source)
        write_json(artifacts / "self-review.json", {"decision": "pass", "patch_sha256": checksum(patch),
                  "source_commit": project["commit"], "changed_files": sorted(targets)})
    elif stage == "acceptance":
        progress("loading_model")
        if checksum(artifacts / "evaluate.py") != project["evaluator_sha256"]:
            raise ValueError("independent evaluator changed")
        model_url = "https://hf-mirror.com/" + project["model_repository"] + "/resolve/" + project["model_revision"] + "/" + project["model_path"]
        model = asset(job, cache, project["model"], model_url, project["model_sha256"])
        run([sys.executable, "-I", str(artifacts / "evaluate.py"), str(build / "bin" / project["target"]),
             str(model), str(artifacts)])
        for filename in CHANGED:
            target = artifacts / filename
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source / filename, target)
        write_reports(name, project, artifacts)
    else:
        raise ValueError("invalid recipe stage")


def write_reports(name, project, artifacts):
    if name == "llama.cpp":
        (artifacts / "REPORT.md").write_text(
            "# llama.cpp b6000 on MetaX C500\n\n"
            "The GGML BLAS backend offloads supported FP32 SGEMM calls through mcBLAS. The HTTP server ran the pinned "
            "TinyStories 15M Q4_0 GGUF. Acceptance checks CPU/GPU token parity, observed mcBLAS calls and cached continuation. "
            "The test leaves attention, token-by-token decode and unsupported operations on CPU. Full CUDA backend parity, "
            "GGUF model coverage and comparative performance are outside this run.\n\n"
            "Reproduce with the fixed b6000 source, `git apply migration.patch`, "
            "`cmake -S . -B build -DGGML_BLAS=ON -DGGML_BLAS_VENDOR=MetaX -DMACA_ROOT=/opt/maca -DGGML_CPU_REPACK=OFF -DLLAMA_CURL=OFF`, "
            "then build `llama-server`. See `evaluate.py` and `evaluation.json`. The model revision is `" + project["model_revision"] + "`.\n",
            encoding="utf-8")
        write_json(artifacts / "maca-experience.json", {"schema_version": 1, "device": "MetaX C500",
            "maca_version": "3.3.0.15", "framework_version": "llama.cpp-b6000", "cards": [{
                "key": "ggml-mcblas-prefill", "title": "用实际 mcBLAS 调用验证 GGML prefill 卸载",
                "observation": "b6000 默认 CPU_REPACK 把部分 Q4_0 权重放进 CPU 专用缓冲区。关闭后，固定 HTTP 验收捕获 mcBLAS SGEMM，且 CPU 与 GPU 生成 token 一致。",
                "suggestion": "用足够长的 prompt 覆盖 GGML BLAS 调度阈值，记录实际 SGEMM 调用，并用 CPU 与冷启动缓存路径作对照。",
                "limit": "结论限 llama.cpp b6000 和 TinyStories 15M Q4_0。未覆盖完整 CUDA 后端移植或性能提升。",
                "families": ["inference-engine", "inference-service"], "signals": ["kv-cache", "ggml-blas"],
                "scope": "matching_environment"}]})
        return
    (artifacts / "REPORT.md").write_text(
        "# whisper.cpp v1.7.6 on MetaX C500\n\n"
        "This trial reused the llama.cpp GGML BLAS patch on the identical upstream BLAS source. "
        "Acceptance transcribed the upstream JFK WAV with the pinned Whisper tiny.en model using `whisper-cli`. "
        "The C500 run recorded mcBLAS SGEMM calls. The normalized transcript and segment offsets matched the CPU baseline. "
        "The result covers this English sample and supported FP32 SGEMM. Other languages, larger models, the server and speed were outside the trial.\n\n"
        "Apply `migration.patch` to pinned v1.7.6, configure `GGML_BLAS=ON`, `GGML_BLAS_VENDOR=MetaX`, "
        "`GGML_CPU_REPACK=OFF`, `MACA_ROOT=/opt/maca`, then build `whisper-cli`. "
        "Model revision `" + project["model_revision"] + "`. Use `evaluate.py` and `evaluation.json` to reproduce and inspect the result.\n",
        encoding="utf-8")
    write_json(artifacts / "maca-experience.json", {"schema_version": 1, "device": "MetaX C500", "maca_version": "3.3.0.15",
        "framework_version": project["framework"], "cards": [{"key": "ggml-blas-cross-project", "title": "按 GGML 源码一致性复用 mcBLAS 补丁",
        "observation": "whisper.cpp v1.7.6 和 llama.cpp b6000 的 GGML BLAS 源码一致。同一补丁使语音转录运行记录到 mcBLAS 调用，转录和分段时间与 CPU 一致。",
        "suggestion": "对 GGML 派生项目先比较 BLAS 源码，核对 CPU_REPACK 和实际调度，再用项目自己的端到端评测验收。",
        "limit": "本次仅覆盖 v1.7.6、tiny.en 和固定英文样本。复用前需核对目标源码和 MACA 版本。",
        "families": ["inference-engine"], "signals": ["ggml-blas"], "scope": "matching_environment"}]})


if __name__ == "__main__":
    main(sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3]))
