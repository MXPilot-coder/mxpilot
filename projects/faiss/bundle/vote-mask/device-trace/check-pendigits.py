import argparse
import csv
import hashlib
import json
import math
from collections import Counter, defaultdict
from pathlib import Path


def rows(path):
    with path.open(encoding="ascii", newline="") as stream:
        yield from csv.DictReader(stream)


def matrix(path):
    with path.open(encoding="ascii", newline="") as stream:
        return [tuple(map(int, row)) for row in csv.reader(stream)]


def check_rank(folder, output, k):
    database = matrix(folder / "database.csv")
    queries = matrix(folder / "queries.csv")
    oracle = {(int(r["ordinal"]), int(r["rank"])): int(r["squared_l2"])
              for r in rows(folder / "integer-oracle.csv")}
    errors = Counter(dict.fromkeys(("shape", "id", "duplicate", "rank", "distance", "order"), 0))
    seen = defaultdict(set)
    previous = {}
    count = 0
    for index, row in enumerate(rows(output)):
        count += 1
        query, rank = int(row["ordinal"]), int(row["rank"])
        returned_id = int(row["id"])
        if query >= len(queries) or (query, rank) != divmod(index, k):
            errors["shape"] += 1
            continue
        if not 0 <= returned_id < len(database):
            errors["id"] += 1
            continue
        errors["duplicate"] += returned_id in seen[query]
        seen[query].add(returned_id)
        direct = sum((a - b) ** 2 for a, b in zip(queries[query], database[returned_id], strict=True))
        actual = float(row["squared_l2"])
        errors["rank"] += direct != oracle[query, rank]
        errors["distance"] += not math.isfinite(actual) or abs(actual - direct) > 0.001
        errors["order"] += direct < previous.get(query, 0)
        previous[query] = direct
    errors["shape"] += abs(count - len(queries) * k)
    return count, errors


def check_trace(folder, mode, k, batch):
    if mode in {"flat", "cpu"}:
        kernels = ("l2SelectMin1<float," if k == 1 else "l2SelectMinK<int, float, 32," if k == 32
                   else "l2SelectMinK<int, float, 64,",)
    elif mode == "interleaved":
        kernels = ("ivfInterleavedScan<", "ivfInterleavedScan2<")
    else:
        kernels = ("ivfFlatScan<",)
    counts = Counter(dict.fromkeys(kernels, 0))
    trace_files = {}
    for file in sorted(folder.glob("*.json")):
        data = file.read_bytes()
        trace_files[file.name] = hashlib.sha256(data).hexdigest()
        for event in json.loads(data)["traceEvents"]:
            args = event.get("args", {})
            if (event.get("ph") == "X" and args.get("device_id") == 0
                    and args.get("complete_ts", 0) > 0 and event.get("dur", 0) > 0):
                for kernel in kernels:
                    if "faiss::gpu::" + kernel in event.get("name", ""):
                        counts[kernel] += 1
    return trace_files, counts, all(count >= math.ceil(513 / batch) for count in counts.values())


def main():
    parser = argparse.ArgumentParser(description="Score Pendigits against the frozen integer reference")
    parser.add_argument("fixture", type=Path)
    parser.add_argument("csv", type=Path)
    parser.add_argument("trace", type=Path)
    parser.add_argument("mode", choices=("flat", "interleaved", "noninterleaved", "cpu"))
    parser.add_argument("k", type=int, choices=(1, 32, 33))
    parser.add_argument("batch", type=int, choices=(256, 513))
    args = parser.parse_args()
    positions, errors = check_rank(args.fixture, args.csv, args.k)
    files, kernels, device = check_trace(args.trace, args.mode, args.k, args.batch)
    result = {
        "mode": args.mode, "k": args.k, "requested_batch": args.batch,
        "rows": positions, "errors": errors, "trace_files": files, "completed_device_kernels": kernels,
        "raw_sha256": hashlib.sha256(args.csv.read_bytes()).hexdigest(),
        "correctness_passed": not any(errors.values()), "gpu_path_passed": device,
    }
    print(json.dumps(result, indent=2))
    return 0 if result["correctness_passed"] and device else 2


if __name__ == "__main__":
    raise SystemExit(main())
