import hashlib
import json
import sys
from collections import Counter
from pathlib import Path

KERNELS = (
    "faiss::gpu::l2SelectMinK<",
    "faiss::gpu::ivfInterleavedScan<",
    "faiss::gpu::ivfInterleavedScan2<",
)


def inspect(folder):
    counts = Counter(dict.fromkeys(KERNELS, 0))
    files = []
    for path in sorted(folder.glob("*.json")):
        raw = path.read_bytes()
        files.append({"name": path.name, "sha256": hashlib.sha256(raw).hexdigest()})
        events = json.loads(raw)["traceEvents"]
        for event in events:
            args = event.get("args") or {}
            if (
                event.get("ph") == "X" and args.get("device_id") == 0
                and isinstance(args.get("complete_ts"), int) and args["complete_ts"] > 0
                and event.get("dur", 0) > 0
            ):
                for kernel in KERNELS:
                    if kernel in event.get("name", ""):
                        counts[kernel] += 1
    return {"trace_files": files, "completed_events_device_0": dict(counts), "gpu_path_passed": all(counts.values())}


if __name__ == "__main__":
    result = inspect(Path(sys.argv[1]))
    print(json.dumps(result, indent=2))
    raise SystemExit(0 if result["gpu_path_passed"] else 2)
