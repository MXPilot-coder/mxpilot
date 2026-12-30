"""Rebuild the exact migration inputs and replay the scoped C500 acceptance."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile


PINS = {
    "quanto": "446d59ededda6cae27e7605788561edb3ab51a0962e36d27ec482d15a3af2b0d",
    "mini-infer": "86325db019b3b24e3a60392e67e138a70c7497e52d5e7ebed4262726d7092ad9",
}
ROOT = Path(__file__).resolve().parent


def digest(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("project", choices=sorted(PINS))
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--model", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--python", required=True, type=Path)
    parser.add_argument("--dependencies", default="")
    args = parser.parse_args()
    out, model = args.out.resolve(), args.model.resolve()
    out.mkdir(parents=True)
    if digest(args.source) != PINS[args.project]:
        raise ValueError("Pinned source archive checksum mismatch")
    env = {**os.environ, "MACA_HOME": "/opt/maca", "MACA_PATH": "/opt/maca", "MACA_VISIBLE_DEVICES": "0",
           "CUDA_VISIBLE_DEVICES": "0", "LD_LIBRARY_PATH": "/opt/maca/lib:/opt/maca/lib64",
           "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1", "OMP_NUM_THREADS": "2", "MAX_JOBS": "3",
           "PYTHONNOUSERSITE": "1", "PYTHONDONTWRITEBYTECODE": "1", "TORCH_EXTENSIONS_DIR": str(out / "extensions")}
    device = subprocess.check_output(["mx-smi", "-L"], env=env, timeout=15).decode()
    if not re.search(r"MXC500\s+\S+\s+Available", device):
        raise ValueError("A C500 device is required")
    sdk = Path("/opt/maca/Version.txt").read_text().strip()
    framework = subprocess.check_output([str(args.python), "-c",
        "import sys,torch;print(sys.version.split()[0]);print(torch.__version__)"], env=env, timeout=20).decode().splitlines()
    stages = {}

    def lane(label, patches):
        path = out / label
        path.mkdir()
        with tarfile.open(args.source) as archive:
            archive.extractall(path, filter="data")
        if args.project == "mini-infer":
            path = next(path.glob("mini-infer-*"))
        for name in patches:
            subprocess.run(["git", "apply", "--ignore-space-change", str(ROOT / name)], cwd=path, check=True, timeout=30)
        return path

    def run(name, source, script, *arguments, limit=135):
        local_env = {**env, "PYTHONPATH": os.pathsep.join(filter(None, [str(source), args.dependencies]))}
        log = out / f"{name}.log"
        stage_json = out / f"{name}.json"
        command = [str(args.python), str(ROOT / script), *[str(arg).replace("$result", str(stage_json)) for arg in arguments]]
        with log.open("wb") as stream:
            try:
                code = subprocess.run(["timeout", "-k", "8", str(limit), *command], env=local_env, cwd=out,
                                      stdout=stream, stderr=subprocess.STDOUT, check=False).returncode
            except OSError as error:
                code = 127
                stream.write(str(error).encode())
        stages[name] = {"exit_code": code, "log_sha256": digest(log)}
        if not stage_json.is_file():
            return code, {}
        stages[name]["result_sha256"] = digest(stage_json)
        return code, json.loads(stage_json.read_bytes())

    checks = {}
    if args.project == "quanto":
        for name, expected in json.loads((ROOT / "original.json").read_bytes())["assets"].items():
            if digest(model / name) != expected:
                raise ValueError(f"Pinned model asset checksum mismatch: {name}")
        original = lane("stock", [])
        patched = lane("patched", ["quanto-maca.patch"])
        code, data = run("stock-unpack", original, "quanto-unpack.py", "$result", "original")
        checks["stock_failure"] = code == 1 and "quanto_cuda.so" in (
            json.dumps(data) + (out / "stock-unpack.log").read_text(errors="replace"))
        code, data = run("candidate-unpack", patched, "quanto-unpack.py", "$result", "patched")
        checks["unpack_device"] = code == 0 and {row["bits"] for row in data.get("records", []) if row["passed"]} == {2, 4}
        code, data = run("mutated-input", patched, "quanto-unpack-corruption.py", "$result")
        checks["mutated_bytes"] = code == 0 and data.get("passed") is True and data.get("device_process") is True
        for suite in ("holdout", "independent"):
            code, data = run(suite, patched, "quanto-model.py", "--model", model, "--original",
                             ROOT / "original.json", "--holdout", ROOT / f"{suite}.json", "--out", "$result", limit=330)
            checks[suite] = code == 0 and data.get("passed") is True
        source_files = ["optimum/quanto/library/extensions/__init__.py", "optimum/quanto/tensor/weights/qbits.py"]
    else:
        stock = lane("patch-off", ["mini-import.patch"])
        patched = lane("patched", ["mini-import.patch", "mini-cache.patch"])
        code, data = run("candidate", patched, "stock-inference-v4.py", "mini-infer",
                         model, "$result", "--fixture", ROOT / "mini-holdout.json", limit=130)
        found = data.get("checks", {})
        checks.update({key: code == 0 and found.get(key) is True for key in (
            "two_workers_on_device", "matching_texts", "positive_stage_times", "repeat_request")})
        code, data = run("patch-off", stock, "stock-inference-v4.py", "mini-infer",
                         model, "$result", "--fixture", ROOT / "mini-holdout.json", limit=130)
        log = (out / "patch-off.log").read_text(errors="replace")
        checks["patch_off"] = code == 1 and "IndexError" in (json.dumps(data) + log) and not data.get("worker_outputs")
        source_files = ["mini_infer/modeling/__init__.py", "mini_infer/runtime/pd_worker.py"]
    report = {"project": args.project, "device": device.splitlines()[1].split(" (UUID")[0], "sdk": sdk,
              "framework": framework, "source_archive_sha256": digest(args.source),
              "source_files": {file: digest(patched / file) for file in source_files},
              "inputs": {file.name: digest(file) for file in sorted(ROOT.iterdir()) if file.is_file()},
              "stages": stages, "checks": {key: {"passed": bool(value)} for key, value in checks.items()},
              "passed": all(checks.values())}
    (out / "result.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return int(not report["passed"])


if __name__ == "__main__":
    raise SystemExit(main())
