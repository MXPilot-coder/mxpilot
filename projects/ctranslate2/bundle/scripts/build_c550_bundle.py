#!/usr/bin/env python3
"""Build a checksum-bound CTranslate2 C550 replay bundle from the pinned checkout."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile


ROOT = Path(__file__).resolve().parents[1]
MODEL_RELATIVE = Path("tests/data/models/v2/aren-transliteration")
SUBMODULE_PATHS = {
    "cpu_features": Path("third_party/cpu_features"),
    "cutlass": Path("third_party/cutlass"),
    "spdlog": Path("third_party/spdlog"),
    "thrust": Path("third_party/thrust"),
    "googletest": Path("third_party/googletest"),
    "cxxopts": Path("third_party/cxxopts"),
    "ruy": Path("third_party/ruy"),
}


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def git(checkout: Path, *args: str) -> str:
    return subprocess.check_output(["git", "-C", str(checkout), *args], text=True).strip()


def write_json(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")


def add_deterministic_tar(tar: tarfile.TarFile, path: Path, arcname: str) -> None:
    data = path.read_bytes()
    info = tarfile.TarInfo(arcname)
    info.size = len(data)
    info.mode = 0o644
    info.mtime = 0
    info.uid = 0
    info.gid = 0
    info.uname = ""
    info.gname = ""
    tar.addfile(info, io.BytesIO(data))


def create_bundle(checkout: Path, output: Path) -> dict:
    plan = json.loads((ROOT / "c550-run-plan.json").read_text(encoding="utf-8"))
    suite = json.loads((ROOT / "c550-run-test-suite.json").read_text(encoding="utf-8"))
    commit = plan["upstream_commit"]
    if git(checkout, "rev-parse", "HEAD") != commit:
        raise ValueError(f"Checkout must be exactly {commit}")
    if git(checkout, "rev-parse", "HEAD^{tree}") != plan["upstream_tree_sha1"]:
        raise ValueError("Checkout tree does not match the frozen upstream tree")

    source_tree_path = ROOT / "source-tree.json"
    source_tree = json.loads(source_tree_path.read_text(encoding="utf-8"))
    if source_tree.get("commit") != commit or source_tree.get("tree_sha1") != plan["upstream_tree_sha1"]:
        raise ValueError("source-tree.json does not match the frozen upstream commit")
    actual_entries = {}
    listing = subprocess.check_output(["git", "-C", str(checkout), "ls-tree", "-r", "-z", commit])
    for record in listing.split(b"\0"):
        if not record:
            continue
        header, raw_name = record.split(b"\t", 1)
        mode, object_type, object_id = header.decode("ascii").split()
        actual_entries[raw_name.decode("utf-8")] = {
            "mode": mode,
            "object_type": object_type,
            "git_blob_sha1": object_id,
        }
    blob_errors = []
    if set(actual_entries) != set(source_tree["entries"]):
        blob_errors.append("path inventory differs")
    for name, entry in source_tree["entries"].items():
        actual = actual_entries.get(name)
        expected_object = entry.get("git_blob_sha1", entry.get("gitlink_commit"))
        if not actual or actual["mode"] != entry["mode"] or actual["git_blob_sha1"] != expected_object:
            blob_errors.append(f"tree entry mismatch {name}")
    if blob_errors:
        raise ValueError("Pinned source blob verification failed: " + "; ".join(blob_errors[:5]))

    for name, relative in SUBMODULE_PATHS.items():
        expected = plan.get("submodule_archives", {}).get(name, {}).get("commit")
        path = checkout / relative
        if not expected or not path.is_dir() or git(path, "rev-parse", "HEAD") != expected:
            raise ValueError(f"Initialize submodule {relative} at pinned commit {expected}")

    expected_runner = sha256_file(ROOT / "run_c550.sh.txt")
    if expected_runner != plan["acceptance_runner_sha256"]:
        raise ValueError("The published C550 runner does not match the frozen plan")
    if sha256_file(ROOT / "fixture.cc") != plan["fixture_source_sha256"]:
        raise ValueError("fixture.cc does not match the frozen plan")
    if sha256_file(ROOT / "generate_holdout.py") != plan["holdout_generator_sha256"]:
        raise ValueError("generate_holdout.py does not match the frozen plan")
    runtime_plan_sha = sha256_file(ROOT / "c550-run-plan.json")
    if suite.get("runtime_plan", {}).get("sha256") != runtime_plan_sha:
        raise ValueError("The frozen C550 suite does not bind c550-run-plan.json")
    if suite.get("run", {}).get("id") != plan.get("run_id"):
        raise ValueError("The C550 suite and runtime plan labels differ")

    with tempfile.TemporaryDirectory(prefix="ctranslate2-c550-bundle-") as temporary:
        stage = Path(temporary)
        source_archive = subprocess.check_output(
            ["git", "-C", str(checkout), "-c", "core.autocrlf=false", "archive", "--format=tar", commit]
        )
        compressed_source = gzip.compress(source_archive, compresslevel=5, mtime=0)
        if sha256_bytes(compressed_source) != plan["source_archive_sha256"]:
            raise ValueError("Canonical source archive digest differs from the frozen plan")

        source_dir = stage / "source"
        source_dir.mkdir(parents=True)
        with tarfile.open(fileobj=io.BytesIO(source_archive), mode="r:") as archive:
            archive.extractall(source_dir, filter="data")
        for name, relative in SUBMODULE_PATHS.items():
            shutil.copytree(checkout / relative, source_dir / relative, ignore=shutil.ignore_patterns(".git"), dirs_exist_ok=True)

        inputs = stage / "inputs"
        inputs.mkdir()
        (inputs / "ctranslate2-source.tar.gz").write_bytes(compressed_source)
        for source_name, target_name in (
            ("ctranslate2-maca-fp32.patch", "ctranslate2-port.patch"),
            ("source-tree.json", "source-tree.json"),
            ("holdout.json", "ctranslate2-holdout.json"),
            ("fixture.cc", "ctranslate2-fixture.cc"),
            ("run_c550.sh.txt", "ctranslate2-c550-run.sh"),
            ("generate_holdout.py", "generate-holdout.py"),
            ("c550-run-plan.json", "c550-run-plan.json"),
            ("c550-run-test-suite.json", "test-suite.json"),
        ):
            shutil.copyfile(ROOT / source_name, inputs / target_name)
        shutil.copyfile(ROOT / "c550-run-plan.json", stage / "plan.json")

        fixture_source = checkout / MODEL_RELATIVE
        fixture_target = stage / "fixtures/models/v2/aren-transliteration"
        fixture_target.mkdir(parents=True)
        for name, expected in plan["model_asset_sha256"].items():
            asset = fixture_source / name
            if not asset.is_file() or sha256_file(asset) != expected:
                raise ValueError(f"Missing or mismatched upstream fixture asset: {asset}")
            shutil.copyfile(asset, fixture_target / name)

        for name in ("reference.tsv", "holdout.tsv", "gold.tsv", "gold-expected.tsv", "batch.tsv", "batch-expected.tsv"):
            shutil.copyfile(ROOT / name, stage / "fixtures" / name)

        selection = json.loads(subprocess.check_output([
            "python", str(ROOT / "generate_holdout.py"),
            "--plan", str(stage / "plan.json"),
            "--holdout", str(inputs / "ctranslate2-holdout.json"),
            "--vocabulary", str(fixture_target / "source_vocabulary.txt"),
        ], text=True))
        expected_holdout = "".join("\t".join(tokens) + "\n" for tokens in selection["prompts"]).encode("utf-8")
        if selection.get("matches_frozen_holdout") is not True or (stage / "fixtures/holdout.tsv").read_bytes() != expected_holdout:
            raise ValueError("The regenerated holdout does not match the executed fixture")

        inventory_files = {}
        for path in sorted(item for item in stage.rglob("*") if item.is_file()):
            relative = path.relative_to(stage).as_posix()
            inventory_files[relative] = {"size": path.stat().st_size, "sha256": sha256_file(path)}
        write_json(stage / "inventory.json", {
            "schema_version": 1,
            "source_commit": commit,
            "source_tree_sha1": plan["upstream_tree_sha1"],
            "files": inventory_files,
        })

        output.parent.mkdir(parents=True, exist_ok=True)
        with output.open("wb") as raw:
            with gzip.GzipFile(filename="", mode="wb", compresslevel=5, fileobj=raw, mtime=0) as compressed:
                with tarfile.open(fileobj=compressed, mode="w", format=tarfile.PAX_FORMAT) as archive:
                    for path in sorted(item for item in stage.rglob("*") if item.is_file()):
                        add_deterministic_tar(archive, path, f"ctranslate2-e2/{path.relative_to(stage).as_posix()}")
        bundle_sha = sha256_file(output)
        output.with_suffix(output.suffix + ".sha256").write_text(f"{bundle_sha}  {output.name}\n", encoding="ascii")
        return {"bundle": str(output), "bundle_sha256": bundle_sha, "files": len(inventory_files), "source_commit": commit}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-checkout", type=Path, required=True, help="Exact upstream checkout with pinned submodules and Git LFS test model")
    parser.add_argument("--out", type=Path, required=True, help="Output frozen .tar.gz bundle")
    args = parser.parse_args()
    result = create_bundle(args.source_checkout.resolve(), args.out.resolve())
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
