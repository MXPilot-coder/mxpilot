#!/usr/bin/env python3
"""Validate a completed NVBench runtime test matrix from raw reports."""

import argparse
import csv
import json
import math
import re
from pathlib import Path


SIZES = {4096, 67108864}
BENCHMARK = "copy_benchmark"
SAMPLE_COUNT = 16


def require(condition, message):
    if not condition:
        raise ValueError(message)


def states(report):
    workloads = report["benchmarks"]
    require(len(workloads) == 1 and workloads[0]["name"] == BENCHMARK, "Unexpected benchmark")
    require(workloads[0]["devices"] == [0], "Expected device 0")
    return workloads[0]["states"]


def bytes_for(state):
    axes = state["axis_values"]
    require(len(axes) == 1 and axes[0]["name"] == "Bytes", "Unexpected benchmark axes")
    return int(axes[0]["value"])


def exit_code(folder):
    return int((folder / "exit.txt").read_text())


def read_run_log(folder):
    log = folder / "run.log"
    return (log if log.is_file() else folder / "run.txt").read_text(encoding="utf-8")


def read_reports(folder):
    doc = json.loads((folder / "result.json").read_text())
    with (folder / "result.csv").open(newline="") as handle:
        rows = list(csv.DictReader(handle))
    return doc, rows, read_run_log(folder)


def check_positive(folder):
    require(exit_code(folder) == 0, "Positive run failed")
    doc, rows, log = read_reports(folder)
    require(len(doc["devices"]) == 1 and doc["devices"][0]["id"] == 0 and
            doc["devices"][0]["name"] == "MetaX C500", "Device fingerprint differs")
    records = re.findall(r"^copy_check phase=nvbench bytes=(\d+) mismatches=(\d+)$", log, re.M)
    require(len(records) == len(SIZES) and {int(size) for size, _ in records} == SIZES
            and all(int(count) == 0 for _, count in records), "NVBench copy mismatch")
    references = re.findall(
        r"^copy_check phase=manual bytes=(\d+) mismatches=0 samples=16 manual_mean_ms=([.\deE+\-]+)$",
        log, re.M,
    )
    require(len(references) == len(SIZES), "Manual copy evidence is missing")
    durations = {int(size): float(value) / 1000 for size, value in references}
    require(durations.keys() == SIZES and all(math.isfinite(t) and t > 0 for t in durations.values()),
            "Invalid manual event timing")
    csv_by_size = {int(row["Bytes"]): row for row in rows}
    cases = states(doc)
    require(len(rows) == len(cases) == len(SIZES) and csv_by_size.keys() == SIZES and
            {bytes_for(state) for state in cases} == SIZES, "Missing or repeated device workloads")
    observed = []
    for state in cases:
        size = bytes_for(state)
        require(state["device"] == 0 and state["is_skipped"] is False, f"Skipped workload {size}")
        summaries = {row["tag"]: row for row in state["summaries"]}
        require(len(summaries) == len(state["summaries"]), "Duplicate JSON summary tag")
        require(not any("sm_clock_rate" in key for key in summaries), "Unverified SM telemetry was reported")
        gpu_seconds = float(summaries["nv/cold/time/gpu/mean"]["data"][0]["value"])
        samples = int(summaries["nv/cold/sample_size"]["data"][0]["value"])
        require(samples == SAMPLE_COUNT and math.isfinite(gpu_seconds) and gpu_seconds > 0,
                "Invalid NVBench device timing")
        row = csv_by_size[size]
        require(row["Benchmark"] == BENCHMARK and row["Device"] == "0" and
                row["Device Name"] == "MetaX C500" and row["Skipped"] == "No" and
                int(row["Samples"]) == samples and int(row["Read Bytes (bytes)"]) == size and
                int(row["Written Bytes (bytes)"]) == size and
                math.isclose(float(row["GPU Time (sec)"]), gpu_seconds, rel_tol=1e-9),
                "CSV disagrees with the device timing or the fixture")
        observed.append({"bytes": size, "samples": samples, "gpu_seconds": gpu_seconds,
                         "manual_gpu_seconds": durations[size],
                         "relative_difference": gpu_seconds / durations[size] - 1})
    return observed


def check_explicit_rejection(folder, diagnostic):
    require(exit_code(folder) == 1 and diagnostic in read_run_log(folder),
            f"Missing explicit rejection in {folder.name}")
    for suffix in ("json", "csv"):
        result = folder / f"result.{suffix}"
        require(not result.exists() or result.stat().st_size == 0, "Rejected option generated a timing report")


def check_corruption(folder):
    require(exit_code(folder) == 0, "Corruption case failed to generate the expected skip reports")
    doc, rows, log = read_reports(folder)
    cases = states(doc)
    require(len(cases) == len(rows) == len(SIZES) and {bytes_for(state) for state in cases} == SIZES and
            {int(row["Bytes"]) for row in rows} == SIZES, "Missing corruption cases")
    for state in cases:
        require(state["is_skipped"] is True and "Device copy failed byte comparison." in state["skip_reason"],
                "Corrupted output was accepted")
    require(all(row["Skipped"] == "Yes" for row in rows), "CSV accepted a corrupted result")
    records = re.findall(r"^copy_check phase=nvbench bytes=(\d+) mismatches=1$", log, re.M)
    require(len(records) == len(SIZES) and {int(size) for size in records} == SIZES, "Corruption control did not run")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    root = parser.parse_args().run
    status = json.loads((root / "status.json").read_text())
    require(status["task_id"] == "nvbench-c500-20261203" and status["phase"] == "complete"
            and status["exit_code"] == 0, "Incomplete runtime test matrix")
    observed = check_positive(root / "positive")
    check_explicit_rejection(root / "invalid-device", "Error handling option --devices `99`")
    check_explicit_rejection(root / "invalid-throttle", "SM throttle sampling is unavailable on MACA.")
    check_corruption(root / "corrupted-output")
    print(json.dumps({"run_id": status["run_id"], "passed": True, "device": "MetaX C500",
                      "cases": observed, "invalid_device_rejected": True,
                      "invalid_throttle_rejected": True, "corrupted_outputs_skipped": len(SIZES)}, indent=2))


if __name__ == "__main__":
    main()
