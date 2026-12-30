# CTranslate2 C550 functional evaluation

[English](EVALUATION.md) · [简体中文](EVALUATION.zh-CN.md)

## Test inputs

The fixed workload uses OpenNMT/CTranslate2 commit `af9cb4e85b0a25f9e8fcf743fca1d3675be4cb3f`, its upstream v2 Aren transliteration regression model, C++ FP32 and greedy decoding. The suite includes the upstream golden input, eight preserved inputs, eight deterministically selected holdout inputs and a two-item batch. Model file digests are listed in `model-manifest.json`.

- Machine-readable test manifest: [test-suite.json](test-suite.json)
- Frozen C550 runtime plan: [c550-run-plan.json](c550-run-plan.json)
- Evaluator: [scripts/verify_result.py](scripts/verify_result.py)
- Raw C550 result: [evidence/run-20261212T184032Z/result.json](evidence/run-20261212T184032Z/result.json)

## Reproduce

Use Python 3.10 or newer and an upstream CTranslate2 checkout at the pinned commit with its recursive submodules and model fixture available. Build the frozen package with the published script:

```sh
python scripts/build_c550_bundle.py --source-checkout <checkout> --out ctranslate2-c550.tar.gz
```

The builder verifies the Git tree and submodule commits, the source-tree manifest, model digests, runner and plan hashes, and the holdout TSV. On one MetaX C550 sGPU with MACA 3.10.2.6, execute:

```sh
bash run_c550.sh.txt ctranslate2-c550.tar.gz <remote-work-directory>
```

Verify the preserved result and outputs with:

```sh
python scripts/verify_result.py
```

## Pass criteria

The result must pass all 21 recorded checks. These include source and package verification, the stock MACA build failure, a successful patched GPU library containing `.mc_fatbin`, seven selected upstream CPU tests, exact CPU/GPU parity for the golden, reference, holdout and batch inputs, and the missing-model control. The frozen holdout TSV must match prompts regenerated from the pinned source vocabulary. The CPU fixture must resolve to the stock CPU library and the GPU fixture to the patched library. Device records must identify the C550 process using the MACA device nodes.

The independent review accepted bounded functional E2 at 61.25/100. Dimension scores are 2/4 for workload, 3/4 for the MACA gap, 3/4 for the deliverable, 2/4 for reuse and 2/4 for maintainability.

## Coverage limits

This result covers one small upstream transliteration regression model through one C++ FP32 path on one C550 sGPU. It does not measure translation quality on production language data, latency, throughput, other CTranslate2 models or quantized inference. AWQ CUDA entry points explicitly report unavailable in this MACA build, and AWQ was not tested. E3 performance acceptance is not established. Public release qualification is tracked separately and requires exact GitLink default-branch readback.
