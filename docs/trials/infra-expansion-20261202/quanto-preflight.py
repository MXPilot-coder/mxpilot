"""Compare native Quanto unpack dispatch with its existing generic PyTorch kernel."""

import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys

import torch
from optimum import quanto


def main(output, mode):
    report = {"project": "huggingface/optimum-quanto", "source_commit": "d0b252b64a93df68594cf8674818df509737c77b",
              "mode": mode, "framework": torch.__version__, "cuda_reported": torch.version.cuda,
              "torch_arches": torch.cuda.get_arch_list(), "device": torch.cuda.get_device_name(0),
              "nvcc_on_path": shutil.which("nvcc") is not None,
              "native_registered": torch._C._dispatch_has_kernel_for_dispatch_key("quanto::unpack", "CUDA"),
              "records": []}
    for bits in (2, 4):
        packed = torch.arange(256, dtype=torch.uint8, device="cuda")
        expected = bytes((value >> shift) & ((1 << bits) - 1) for shift in range(0, 8, bits) for value in range(256))
        item = {"bits": bits, "passed": False}
        try:
            result = torch.ops.quanto.unpack(packed, bits)
            torch.cuda.synchronize()
            observed = bytes(result.cpu().tolist())
            item.update({"passed": observed == expected and result.is_cuda, "data_sha256": hashlib.sha256(observed).hexdigest(),
                         "negative_difference_detected": observed != bytes([expected[0] ^ 1]) + expected[1:]})
        except (RuntimeError, OSError, ValueError) as exc:
            item["error"] = f"{type(exc).__name__}: {exc}"[:3000]
        report["records"].append(item)
    report["passed"] = all(item["passed"] for item in report["records"])
    report["gpu_worker_observed"] = str(__import__("os").getpid()) in subprocess.check_output(["mx-smi"], text=True)
    Path(output).write_text(json.dumps(report, indent=2) + "\n")
    return int(not report["passed"])


if __name__ == "__main__":
    raise SystemExit(main(*sys.argv[1:]))
