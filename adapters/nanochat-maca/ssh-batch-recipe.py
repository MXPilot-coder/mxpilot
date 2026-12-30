"""Replay the reviewed NanoChat MACA port against its frozen source and evaluator."""

import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys


REPOSITORY = "https://github.com/karpathy/nanochat"
COMMIT = "92d63d4e8bb4df75c3b71618f31ddde2378b2bcd"
PATCH_SHA = "5e8f922b5352305aacc489ce3df3ac0e265eeb43f78dff1e2eb88a655c44997f"
EVAL_SHA = "8b0173a40c3e6de3adfdc53943f430dcd135e03b981d0f638b3527c729285686"
ASSETS = Path.home() / ".local/share/mxpilot/batch-recipes/nanochat-assets"
PYTHON = "/opt/conda/bin/python"


def read_verified(name, digest):
    data = (ASSETS / name).read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError("Approved NanoChat asset SHA-256 mismatch: " + name)
    return data


def git(worktree, *args):
    return subprocess.check_output(
        ["git", "-c", "core.hooksPath=/dev/null", "-C", str(worktree), *args],
        env={**os.environ,"GIT_TERMINAL_PROMPT":"0","GIT_CONFIG_NOSYSTEM":"1","GIT_CONFIG_GLOBAL":"/dev/null"},
    )


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")


def main(stage, task_file, artifacts):
    task=json.loads(task_file.read_text(encoding="utf-8"))
    if (task["source_url"], task["source_commit"], task["license"]) != (REPOSITORY, COMMIT, "MIT"):
        raise ValueError("This replay recipe is limited to the reviewed NanoChat commit")
    worktree = artifacts.parent / "source"
    patch_path = artifacts / "migration.patch"
    if stage == "migrating":
        patch_path.write_bytes(read_verified("migration.patch", PATCH_SHA))
        worktree.mkdir()
        git(worktree,"init","--template=")
        git(worktree,"fetch","--depth=1","--no-tags",REPOSITORY+".git",COMMIT)
        git(worktree,"checkout","--detach","FETCH_HEAD")
        if git(worktree,"rev-parse","HEAD").decode().strip()!=COMMIT:
            raise ValueError("Unexpected upstream commit")
        git(worktree,"apply","--check",str(patch_path))
        git(worktree,"apply",str(patch_path))
        shutil.copyfile(worktree / "LICENSE",artifacts / "LICENSE")
    elif stage == "self_review":
        if hashlib.sha256(patch_path.read_bytes()).hexdigest()!=PATCH_SHA:
            raise ValueError("Reviewed patch changed")
        changed = git(worktree,"diff","--name-only","HEAD").decode().splitlines()
        targets = {"nanochat/gpt.py","nanochat/tokenizer.py"}
        if set(changed)!=targets or git(worktree,"ls-files","--others","--exclude-standard"):
            raise ValueError("Unexpected changed or untracked source file")
        git(worktree,"diff","--check","HEAD")
        if git(worktree,"diff","--binary","HEAD") != patch_path.read_bytes():
            raise ValueError("Checked-out bytes differ from the reviewed patch")
        for filename in changed:
            compile((worktree / filename).read_bytes(),filename,"exec")
        write_json(artifacts / "self-review.json",{"decision":"pass","patch_sha256":PATCH_SHA,"changed_files":changed})
    elif stage == "acceptance":
        evaluator = artifacts.parent / "evaluate.py"
        evaluator.write_bytes(read_verified("evaluate.py", EVAL_SHA))
        shutil.copyfile(evaluator, artifacts / "evaluate.py")
        result = artifacts.parent / "gpu-evaluation.json"
        env = {**os.environ,"MACA_HOME":"/opt/maca","MACA_PATH":"/opt/maca","NANOCHAT_DTYPE":"float32",
               "HF_HUB_OFFLINE":"1","PYTHONDONTWRITEBYTECODE":"1"}
        subprocess.run([PYTHON,str(evaluator),str(worktree),str(result)],env=env,check=True)
        value=json.loads(result.read_text(encoding="utf-8"))
        if value["cases_passed"] != 3 or len(value["cases"]) != 3:
            raise ValueError("Frozen NanoChat evaluation did not complete")
        sdk = subprocess.check_output(["mx-smi"],text=True,timeout=8)
        import re
        version = re.search(r"MACA Version:\s*([0-9.]+)",sdk)
        if not version:
            raise ValueError("Cannot read MACA version")
        value.update(passed=True,patch_sha256=PATCH_SHA,maca_version=version[1],
                     checks={row["name"]:{"passed":True,**row} for row in value["cases"]})
        write_json(artifacts / "evaluation.json",value)
        for filename in ("nanochat/gpt.py", "nanochat/tokenizer.py"):
            target = artifacts / filename
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(worktree / filename,target)
        (artifacts / "REPORT.md").write_text(
            "# NanoChat GPU replay\n\n"
            "The reviewed compatibility patch was reapplied to the frozen upstream commit. "
            "All three fixed FP32 GPU checks passed. The workload uses random weights. "
            "Pretrained checkpoints, HTTP service and comparative performance were outside this replay.\n\n"
            "See evaluation.json for the actual device, MACA version and error bounds.\n",
            encoding="utf-8",
        )
    else:
        raise ValueError("Invalid stage")


if __name__=="__main__":
    main(sys.argv[1],Path(sys.argv[2]),Path(sys.argv[3]))
