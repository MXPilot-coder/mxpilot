#!/usr/bin/env python3
"""Check exact INT2 and INT4 unpacking after changing one real packed input."""

import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

import torch
from optimum import quanto  # Registers the Quanto custom operators.


def verify(bits):
    values = bytes(range(256))
    perturbed = bytes([values[0] ^ 1]) + values[1:]

    def oracle(packed):
        mask = (1 << bits) - 1
        return bytes((value >> shift) & mask for shift in range(0, 8, bits) for value in packed)

    def execute(packed):
        tensor = torch.tensor(list(packed), dtype=torch.uint8, device="cuda")
        result = torch.ops.quanto.unpack(tensor, bits)
        torch.cuda.synchronize()
        if result.device.type != "cuda":
            raise RuntimeError("Quanto unpack ran without CUDA device output")
        return bytes(result.cpu().tolist())

    clean = execute(values)
    changed = execute(perturbed)
    differences = [i for i, (a, b) in enumerate(zip(clean, changed, strict=True)) if a != b]
    passed = clean == oracle(values) and changed == oracle(perturbed) and differences == [0]
    return {"bits": bits, "passed": passed, "input_count": len(values),
            "changed_input_indices": [0], "changed_output_indices": differences,
            "clean_sha256": hashlib.sha256(clean).hexdigest(),
            "mutated_sha256": hashlib.sha256(changed).hexdigest()}


def main(receipt):
    if torch.cuda.device_count() != 1 or torch.cuda.get_device_name(0) != "MetaX C500":
        raise RuntimeError("Exactly one visible C500 is required")
    rows = [verify(bits) for bits in (2, 4)]
    snapshot = subprocess.check_output(["mx-smi", "--show-process"], text=True, timeout=10)
    pid = os.getpid()
    receipt.with_suffix(".mx-smi.txt").write_text(snapshot)
    observed = bool(re.search(rf"\|\s*0\s+{pid}\s+.+?\s+[1-9]\d*\s*\|", snapshot))
    native = torch._C._dispatch_has_kernel_for_dispatch_key("quanto::unpack", "CUDA")
    passed = all(row["passed"] for row in rows) and observed and not native
    receipt.write_text(json.dumps({"passed": passed, "checks": rows, "pid": pid,
        "device_process": observed, "framework": torch.__version__, "cuda_kernel_registered": native},
        indent=2) + "\n")
    return int(not passed)


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1])))
