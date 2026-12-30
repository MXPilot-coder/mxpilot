"""Execute a fixed ten-job plan serially on a verified C500 node."""

import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import signal
import subprocess


def now():
    return datetime.now(timezone.utc).isoformat()


def write(path, value):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temp.replace(path)


def run_job(command, output, timeout):
    with output.open("wb") as log:
        child = subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
        try:
            return child.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            try:
                import os
                os.killpg(child.pid, signal.SIGTERM)
                child.wait(timeout=12)
            except subprocess.TimeoutExpired:
                os.killpg(child.pid, signal.SIGKILL)
                child.wait()
            return 124


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    data = args.plan.read_bytes()
    plan = json.loads(data)
    ids = [job["id"] for job in plan["jobs"]]
    if len(ids) != 10 or len(set(ids)) != 10 or any(not re.fullmatch(r"[a-z0-9]+", name) for name in ids):
        raise ValueError("Expected ten unique task IDs")
    sdk = Path("/opt/maca/Version.txt").read_text().strip()
    device = subprocess.check_output(["mx-smi"], text=True, timeout=12)
    if sdk != "Version:" + plan["maca_version"] or plan["device"] not in device:
        raise RuntimeError("C500/MACA environment differs from frozen plan")
    recipe = Path(__file__).resolve().with_name("jobs.sh")
    out = args.out.resolve()
    out.mkdir()
    status = out / "status.json"
    ledger = {"batch_id": plan["id"], "started_at": now(), "state": "running",
              "plan_sha256": hashlib.sha256(data).hexdigest(),
              "recipe_sha256": hashlib.sha256(recipe.read_bytes()).hexdigest(),
              "jobs": [{**job, "state": "queued", "task_id": f"{plan['id']}/{job['id']}"} for job in plan["jobs"]]}
    write(status, ledger)
    for job in ledger["jobs"]:
        folder = out / job["id"]
        folder.mkdir()
        job.update(state="running", started_at=now())
        write(status, ledger)
        try:
            rc = run_job(["bash", str(recipe), job["id"], str(folder)], folder / "task.log", job["timeout_seconds"])
            job.update(state="finished" if rc == 0 else "timed_out" if rc == 124 else "failed",
                       exit_code=rc, finished_at=now())
        except OSError as error:
            job.update(state="failed", error=str(error), finished_at=now())
        write(status, ledger)
    ledger.update(state="finished", finished_at=now())
    write(status, ledger)


if __name__ == "__main__":
    main()
