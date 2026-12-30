# FAISS C500 functional evaluation

[简体中文](EVALUATION.zh-CN.md)

## Recorded results

| Workload | Checks on one C500 |
| --- | --- |
| Optdigits, 1,797 queries | Flat and exhaustive IVFFlat each passed 17,970 ranked positions. Four-list IVFFlat recall at 10 was 99.7218%. |
| Pendigits, 513 selected queries | All 18 configurations of Flat, interleaved IVF and noninterleaved IVF passed 203,148 ranked positions. |
| Negative cases | The Optdigits evaluator detected the intentionally corrupted ID. Both trace gates rejected a correct CPU-only result. |

The traced Optdigits run captured completed `l2SelectMinK`, `ivfInterleavedScan` and `ivfInterleavedScan2` device events. Pendigits uses a separate integer exhaustive oracle, k=1, 32 and 33, and batches of 513 or 256/256/1. The noninterleaved run reuses the same CPU-trained IVF lists and assignments. [Test suite](test-suite.json) · [Result matrix](vote-mask/device-trace/holdout-run-01/matrix.csv) · [Trace summary](vote-mask/device-trace/run-03/device.json) · [Dataset attribution](NOTICE.txt)

The checked-in evidence includes summaries for every configuration and full ranked outputs for the K=33 tail-batch Flat and interleaved cases. The raw Flat trace for that case and the original complete evidence hash list are included. The replay generates new row-level files and traces for every case. [Flat rows](vote-mask/device-trace/holdout-run-01/flat-k33-b256/results.csv) · [IVF rows](vote-mask/device-trace/holdout-run-01/interleaved-k33-b256/results.csv) · [Original hash list](vote-mask/device-trace/holdout-run-01/evidence.sha256.txt)

## Reproduce

Use the pinned FAISS Git objects, the official Optdigits archive and the official Pendigits training and test files. The host needs a C500, MACA 3.3.0.15 under `/opt/maca`, cu-bridge, mcTracer, CMake 3.31, a C++20 host compiler, OpenBLAS with LAPACK, Python 3 with NumPy, git and flock. Initialize the usual MXPilot GPU lock path if this is a standalone test node. Run in an unused output directory.

~~~sh
bash replay.sh.txt "$OUT" "$UPSTREAM_GIT" "$OPTDIGITS_ZIP" "$PENDIGITS_TRAIN" "$PENDIGITS_TEST"
~~~

The Pendigits arguments must retain their official names `pendigits.tra` and `pendigits.tes`. The replay checks their digests and regenerates the frozen query rows and the CPU integer oracle. It checks the upstream commit and the SHA-256s of the source patch, workload sources and fixtures. [Replay script](replay.sh.txt) · [Reviewer plan](vote-mask/device-trace/holdout-design.json) · [Fixture hashes](vote-mask/device-trace/holdout-fixture.json)

## Scope

The evidence covers functional FP32 L2 retrieval against the CPU reference on one C500. NVIDIA timing and relative speed, distributed search, FP16, PQ accuracy and production service load are outside the measured scope.
