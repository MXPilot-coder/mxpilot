#!/usr/bin/env python3
"""Verify the published CTranslate2 C550 result and its fixed CPU/GPU fixtures."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import sys


ROOT = Path(__file__).resolve().parents[1]
RESULTS = ROOT / "results"
CHECKS = (
    "package_verified",
    "c550_device_visible",
    "expected_framework",
    "sdk_version_pinned",
    "holdout_generation_reproducible",
    "runtime_plan_bound",
    "executing_runner_bound",
    "holdout_fixture_matches_selection",
    "run_labels_bound",
    "stock_gpu_gap_captured",
    "complete_port_patch_applied",
    "candidate_gpu_build",
    "candidate_contains_maca_fatbin",
    "cpu_regression_tests",
    "original_cpu_gpu_parity",
    "independent_holdout_cpu_gpu_parity",
    "upstream_known_translation",
    "upstream_batch_translation",
    "correct_library_pairing",
    "gpu_process_observed",
    "missing_model_control",
)


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def require(condition: bool, errors: list[str], message: str) -> None:
    if not condition:
        errors.append(message)


def compare_files(left: Path, right: Path, errors: list[str], label: str) -> None:
    require(left.is_file(), errors, f"missing {left.relative_to(ROOT)}")
    require(right.is_file(), errors, f"missing {right.relative_to(ROOT)}")
    if left.is_file() and right.is_file():
        require(left.read_bytes() == right.read_bytes(), errors, f"byte mismatch: {label}")


def main() -> int:
    errors: list[str] = []
    result = load_json(RESULTS / "result.json")
    package = load_json(RESULTS / "package-verification.json")
    public_suite_path = ROOT / "publication-test-suite.json"
    suite = load_json(public_suite_path if public_suite_path.is_file() else ROOT / "test-suite.json")
    run_suite = load_json(ROOT / "c550-run-test-suite.json")
    plan = load_json(ROOT / "c550-run-plan.json")
    holdout = load_json(ROOT / "holdout-selection-verification.json")
    assessment = load_json(ROOT / "assessment.json")
    binding = load_json(ROOT / "assessment-binding-verification.json")

    require(result.get("passed") is True, errors, "raw C550 result is not passed")
    checks = result.get("checks", {})
    require(set(checks) == set(CHECKS), errors, "raw result check set differs from this evaluator")
    require(all(checks.get(name) is True for name in CHECKS), errors, "one or more C550 result checks failed")
    suite_source = suite.get("source") or {
        "repository_url": suite.get("repository"),
        "commit": suite.get("commit"),
    }
    require(suite.get("schema_version", 1) == 1, errors, "evaluation suite schema is invalid")
    require(suite_source.get("repository_url") == "https://github.com/OpenNMT/CTranslate2", errors,
            "evaluation suite upstream URL differs")
    require(suite_source.get("commit") == result.get("source_commit"), errors,
            "evaluation suite upstream commit differs")
    require({case.get("id") for case in suite.get("cases", [])} == set(CHECKS), errors,
            "bilingual evaluation case IDs differ from the raw checks")

    require(run_suite.get("source", {}).get("commit") == result.get("source_commit"), errors,
            "frozen C550 suite upstream commit differs")
    require(binding.get("passed") is True, errors, "assessment binding verification did not pass")
    require(binding.get("assessment_plan_sha256") == assessment.get("result", {}).get("plan_sha256"), errors,
            "assessment plan digest differs from its verified binding")
    require(binding.get("fixture", {}).get("path") == assessment.get("plan", {}).get("fixture", {}).get("path"), errors,
            "assessment fixture path differs from its verified binding")
    require(binding.get("fixture", {}).get("sha256") == assessment.get("plan", {}).get("fixture", {}).get("sha256"), errors,
            "assessment fixture digest differs from its verified binding")
    require(run_suite.get("acceptance_runner", {}).get("sha256") == result.get("provenance", {}).get("executing_runner_sha256"),
            errors, "frozen C550 suite runner digest differs")
    require(sha256(ROOT / "run_c550.sh.txt") == result.get("provenance", {}).get("executing_runner_sha256"),
            errors, "published runner digest differs from the executed runner")
    require(sha256(ROOT / "c550-run-plan.json") == result.get("provenance", {}).get("runtime_plan_sha256"),
            errors, "published C550 runtime plan digest differs")
    require(sha256(ROOT / "c550-run-test-suite.json") == result.get("provenance", {}).get("test_suite_sha256"),
            errors, "published frozen suite digest differs")
    require(result.get("provenance", {}).get("plan_run_label") == result.get("provenance", {}).get("test_suite_run_label"),
            errors, "plan and frozen suite labels differ")

    require(package.get("passed") is True, errors, "remote package verification did not pass")
    require(not package.get("inventory_errors"), errors, "remote inventory verification has errors")
    require(not package.get("upstream_blob_errors"), errors, "remote upstream source verification has errors")
    require(not package.get("model_asset_errors"), errors, "remote model fixture verification has errors")
    require(package.get("holdout_fixture_matches_selection") is True, errors,
            "remote holdout TSV differs from the generated selection")
    require(holdout.get("matches_executed_fixture") is True, errors,
            "saved holdout-selection receipt does not match the executed fixture")
    require(holdout.get("run_id") == result.get("run_id"), errors,
            "holdout receipt is bound to another run")
    compare_files(ROOT / "holdout.tsv", ROOT / "results/holdout-input.tsv", errors, "holdout fixture")

    for cpu_name, gpu_name in (
        ("gold-cpu.tsv", "gold-gpu.tsv"),
        ("reference-cpu.tsv", "reference-gpu.tsv"),
        ("holdout-cpu.tsv", "holdout-gpu.tsv"),
        ("batch-cpu.tsv", "batch-gpu.tsv"),
    ):
        compare_files(RESULTS / cpu_name, RESULTS / gpu_name, errors, cpu_name.replace("cpu", "CPU") + "/GPU")
    compare_files(ROOT / "gold-expected.tsv", RESULTS / "gold-gpu.tsv", errors, "upstream golden")
    compare_files(ROOT / "batch-expected.tsv", RESULTS / "batch-gpu.tsv", errors, "batch expected output")

    expected_holdout_sha = holdout.get("executed_fixture", {}).get("sha256")
    require(expected_holdout_sha == sha256(ROOT / "holdout.tsv"), errors, "holdout input digest differs")
    expected_run = result.get("run_id")
    require(expected_run == holdout.get("run_id"), errors, "run identity differs")
    require(result.get("build", {}).get("cpu_test_exit") == 0, errors, "selected CPU regressions did not pass")
    require(result.get("holdout", {}).get("case_count") == 8, errors, "holdout case count differs")
    require(result.get("holdout", {}).get("distinct_outputs") == 8, errors, "holdout outputs are not distinct")
    require(result.get("fixture_linkage", {}).get("cpu_uses_stock_cpu_library") is True, errors,
            "CPU fixture did not use the stock CPU library")
    require(result.get("fixture_linkage", {}).get("gpu_uses_patched_gpu_library") is True, errors,
            "GPU fixture did not use the patched MACA library")

    for filename, expected_digest in result.get("evidence_hashes", {}).items():
        path = RESULTS / filename
        require(path.is_file(), errors, f"missing hashed evidence {filename}")
        if path.is_file():
            require(sha256(path) == expected_digest, errors, f"evidence digest differs: {filename}")

    report = {"passed": not errors, "checks": {name: checks.get(name) is True for name in CHECKS}, "errors": errors}
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if not errors else 1


if __name__ == "__main__":
    raise SystemExit(main())
