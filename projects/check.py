"""List MXPilot releases or verify their contents offline. Python 3.10+."""
import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def read(path, expected=None):
    if path.is_symlink() or not path.resolve().is_relative_to(ROOT):
        raise ValueError(f"Unsafe path {path}")
    data = path.read_bytes()
    if expected and hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f"Checksum mismatch in {path.relative_to(ROOT)}")
    return data


def check(entry):
    folder = ROOT / entry["folder"]
    release = json.loads(read(folder / "release.json", entry["release_sha256"]))
    if entry["commit"] != release["upstream_commit"] or entry["title"] != release["project"]:
        raise ValueError("Project or upstream revision mismatch")
    for name, digest in release["sha256"].items():
        read(folder / name, digest)
    original = json.loads(read(folder / "bundle/mxpilot-manifest.json"))
    if original["manifest_sha256"] != release["original_manifest"]:
        raise ValueError("Wrong release manifest")
    for item in original["files"]:
        read(folder / "bundle" / item["path"], item["sha256"])
    if release["adapted"]:
        suite = json.loads(read(folder / "bundle/test-suite.json"))
        for name, digest in suite["after"]["candidate"].items():
            read(folder / "adapted" / name, digest)
    return len(release["sha256"]) + 1


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("folder", nargs="?", help="Project folder, e.g. duo-attention")
    args.add_argument("--list", action="store_true", help="Print project names and evidence levels")
    args.add_argument("--device", choices=["C500", "C550"])
    args.add_argument("--e2", action="store_true", help="Only independently accepted E2 projects")
    options = args.parse_args()
    catalog = json.loads(read(ROOT / "catalog.json"))
    rows = catalog["projects"]
    if len({r["folder"] for r in rows}) != len(rows) or len(rows) != catalog["count"]:
        args.error("Catalog has duplicate or missing entries")
    chosen = [r for r in rows if (not options.folder or options.folder == r["folder"])
              and (not options.device or r["device"] == options.device)
              and (not options.e2 or r["tier"] == "E2")]
    if not chosen:
        args.error("No matching project. Use --list for folder names.")
    files = failures = 0
    for row in chosen:
        key = row["folder"]
        if options.list:
            print(f'{key:28s} {row["device"]}  {row["tier"]:19s} {row["title"]}')
            continue
        try:
            files += check(row)
            print(f"OK    {key}")
        except (OSError, ValueError, KeyError, TypeError) as exc:
            print(f"FAIL  {key}  {exc}")
            failures += 1
    if failures:
        raise SystemExit(f"{failures} failed out of {len(chosen)} projects")
    if not options.list:
        print(f"Verified {len(chosen)} projects and {files} files offline. No GPU workload was run.")


if __name__ == "__main__":
    main()
