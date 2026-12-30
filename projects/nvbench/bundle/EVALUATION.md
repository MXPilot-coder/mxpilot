# NVBench evaluation on a single C500

[简体中文](EVALUATION.zh-CN.md)

The [frozen plan](plan.json) specifies the build and correctness controls. The [test suite](test-suite.json) binds the commands, inputs and checks. The release replay uses the actual NVBench library and a separately compiled [consumer](copy-benchmark.cu), with a fresh build from pinned dependency archives.

On Linux with MACA 3.3.0.15 mounted at `/opt/maca`, use GNU C++, CMake 3.31.10, Python 3, Git, Bash, curl and coreutils. Set `MXPILOT_CMAKE_BIN` if CMake is outside your PATH. Set `MXPILOT_GPU_LOCK` to the existing common lock file on a shared worker. On a dedicated node create the lock file once, then reuse it for all runs.

```sh
bash fetch-inputs.sh.txt inputs
bash run-maca-build.sh.txt inputs replay
export MXPILOT_GPU_LOCK="$PWD/gpu-acceptance.lock"  # dedicated node only
touch "$MXPILOT_GPU_LOCK"
bash run-copy-benchmark.sh.txt nvbench-build-replay replay
python3 evaluate.py nvbench-copy-replay
```

The RAPIDS 25.12 archive is accepted only at its pinned SHA-256. The tested ref resolves to `edc8773f660e15fa2948324df5dc1a1bb7d9d1cc`. If the branch moves, use an offline copy matching the recorded checksum. The download helper fails on mismatched archive bytes.

| Copy size | NVBench mean | Manual event mean | Samples per path |
| --- | ---: | ---: | ---: |
| 4 KiB | 17.792 μs | 14.864 μs | 16 |
| 64 MiB | 139.200 μs | 141.216 μs | 16 |

Both paths read back and compare every byte. The independent timer times the same asynchronous device-to-device copy with GPU events on the benchmark stream. Reported timing differences describe this single C500 replay. They do not establish timer calibration or cross-platform performance.

The evaluator requires both report formats to agree, rejects false success when a corrupted check exits zero with a skipped state, and verifies that invalid device and unsupported throttle settings produce no accepted timing row. The release retains raw JSON, CSV, per-case exits and logs alongside the [evaluation summary](evaluation.json). The [assessment](assessment.json) records the failed stock baseline and comparison scope.
