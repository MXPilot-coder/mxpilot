"""Record provider-reported tokens for one MXPilot CLI invocation or saved event stream."""

import argparse
from contextlib import nullcontext
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys


def now():
    return datetime.now(timezone.utc).isoformat()


def count(usage, name):
    value = usage.get(name)
    return value if type(value) is int and value >= 0 else None


def normalize(provider, usage):
    if not isinstance(usage, dict):
        return None
    primary = count(usage, "input_tokens")
    output = count(usage, "output_tokens")
    if primary is None or output is None:
        return None
    if provider == "codex":
        cached = count(usage, "cached_input_tokens")
        if cached is not None and cached > primary:
            return None
        return {"input_tokens": primary, "cached_input_tokens": cached, "cache_creation_input_tokens": None,
                "output_tokens": output, "total_tokens": primary + output}
    cached = count(usage, "cache_read_input_tokens")
    created = count(usage, "cache_creation_input_tokens")
    # Claude's input_tokens excludes reads and writes to the prompt cache.
    inclusive = primary + cached + created if cached is not None and created is not None else None
    return {"input_tokens": inclusive, "uncached_input_tokens": primary, "cached_input_tokens": cached,
            "cache_creation_input_tokens": created, "output_tokens": output,
            "total_tokens": inclusive + output if inclusive is not None else None}


def summarize(provider, stream, returncode):
    rows, threads, malformed, saw_failure = [], set(), 0, False
    for line in stream:
        try:
            event = json.loads(line)
        except (ValueError, UnicodeError):
            malformed += 1
            continue
        if not isinstance(event, dict):
            continue
        kind = event.get("type")
        if kind in ("thread.started", "result"):
            identity = event.get("thread_id") if provider == "codex" else event.get("session_id")
            if isinstance(identity, str) and re.fullmatch(r"[a-fA-F0-9-]{32,36}", identity):
                threads.add(identity)
        if (provider == "codex" and kind == "turn.failed") or (provider == "claude" and kind == "result" and event.get("is_error") is True):
            saw_failure = True
        preferred = "turn.completed" if provider == "codex" else "result"
        if kind == preferred:
            rows.append(normalize(provider, event.get("usage")))
    if len(threads) > 1 or (provider == "claude" and len(rows) > 1):
        raise ValueError("Expected the raw output of one CLI invocation")
    known = [row for row in rows if row is not None]
    keys = ("input_tokens", "cached_input_tokens", "cache_creation_input_tokens", "output_tokens", "total_tokens")
    totals = {key: sum(row[key] for row in known) if known and all(row[key] is not None for row in known) else None for key in keys}
    counts = "unknown"
    if known:
        counts = "complete" if returncode == 0 and not saw_failure and len(known) == len(rows) and not malformed and totals["total_tokens"] is not None else "partial"
    return {"counts_status": counts, "usage_events": len(known), "non_json_lines": malformed,
            "provider_session_id": next(iter(threads), None), "tokens": totals,
            "outcome": "failed" if saw_failure or returncode not in (0, None) else "success" if returncode == 0 else "unknown"}


def digest(path):
    value = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(chunk)
    return value.hexdigest()


def write(path, record):
    with path.open("x", encoding="utf-8", newline="\n") as handle:
        json.dump(record, handle, indent=2)
        handle.write("\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--phase", choices=("development", "repair", "review"), required=True)
    parser.add_argument("--provider", choices=("codex", "claude"), required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--out", type=Path, required=True, help="New or empty directory for this invocation")
    parser.add_argument("--events", type=Path, help="Import raw JSON or JSONL for one prior invocation")
    parser.add_argument("--exit-code", type=int, help="Independent process exit status when importing")
    parser.add_argument("--cwd", type=Path)
    parser.add_argument("--timeout", type=int, default=600)
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if not re.fullmatch(r"github\.com/[a-z0-9_.-]+/[a-z0-9_.-]+", args.project):
        parser.error("Use a lowercase, canonical GitHub project ID")
    command = args.command[1:] if args.command[:1] == ["--"] else args.command
    if bool(command) == bool(args.events) or (command and args.exit_code is not None) or args.timeout < 1:
        parser.error("Supply either an import or one command and a positive timeout")
    if command and ((args.provider == "codex" and "--json" not in command) or
                    (args.provider == "claude" and not any(flag in command for flag in ("json", "stream-json")))):
        parser.error("Select the provider's machine-readable CLI output")
    os.umask(0o077)
    args.out.mkdir(parents=True, exist_ok=True)
    if any(args.out.iterdir()):
        parser.error("Receipt directory must be empty. Give each retry a new run ID and directory.")
    started = now()
    code, events = args.exit_code, args.events
    capture = "import"
    if command:
        capture = "cli"
        # Create a reservation before starting any possibly billable run.
        write(args.out / "invocation.json", {"project":args.project,"run_id":args.run_id,"phase":args.phase,"started_at":started})
        events = args.out / "private-events.jsonl"
        with events.open("xb") as output, (args.out / "private-stderr.log").open("xb") as error:
            try:
                code = subprocess.run(command, cwd=args.cwd, stdout=output, stderr=error, timeout=args.timeout).returncode
            except subprocess.TimeoutExpired:
                code = 124
            except OSError:
                code = 127
    with events.open("rb") as stream:
        usage = summarize(args.provider, stream, code)
    source = "codex.exec.turn.completed" if args.provider == "codex" else "claude.result.usage"
    record = {"schema_version":1, "project":args.project, "run_id":args.run_id, "phase":args.phase,
              "provider":args.provider, "requested_model":args.model, "capture":capture,
              "usage_source":source if usage["usage_events"] else "unavailable",
              "source_sha256":digest(events), "started_at":started if command else None,
              "recorded_at":now(), "exit_code":code, **usage}
    write(args.out / "agent-usage.json", record)
    print(json.dumps(record))
    return code if command else 0


if __name__ == "__main__":
    raise SystemExit(main())
