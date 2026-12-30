# Deformable DETR · Evaluation

[简体中文](README.zh-CN.md) · [English](README.md) · [Evaluation](EVALUATION.md) · [MXPilot](https://www.gitlink.org.cn/MXPilot/mxpilot)

## Inputs and checks

The following scripts generate inputs from fixed seeds. The table shows the initial seed for each process. Follow the JSON links for individual seeds and tensor statistics.

[holdout.py](tests/holdout.py) · [judge.py](tests/judge.py) · [regression.py](tests/regression.py) · [test-suite.json](test-suite.json)

Device outputs must use visible device 0 and references must be on CPU. Require matching nonempty shapes and finite values. The per-element bound is `1e-4 + 1e-3 × abs(CPU)`. Exact fields require equality.

Stock and import-only controls must reproduce the recorded gap. A met criterion can be an expected failure. A dash indicates no numerical comparison.

|Case|Variant|Seed|Exit|Elements|Max absolute error|Criterion|
|---|---|---:|---:|---:|---:|---|
|[b2-upstream](records/b2-upstream.json)|stock|2812251|1|0|—|Met|
|[b2-imports](records/b2-imports.json)|imports|2812251|1|0|—|Met|
|[regression-1](records/regression-1.json)|candidate|2812251|0|9,320|1.248e-06|Met|
|[regression-2](records/regression-2.json)|candidate|2812379|0|9,320|9.85e-07|Met|
|[independent-1](records/independent-1.json)|candidate|2826073|0|31,956|2.487e-14|Met|
|[independent-2](records/independent-2.json)|candidate|2827181|0|31,956|3.197e-14|Met|

## Run one case

Follow the [setup steps](README.md) first. This command replays a single candidate case.


```bash
python3 -IB evaluate.py --run --archive upstream.tar.gz --case regression-1
```


## Troubleshooting

- If the archive digest differs, check the commit and archive source. Preserve the recorded hashes.
- Use an environment with one assigned visible GPU.
- If imports fail, check virtual environment activation and the vendor image. Keep the MetaX build of PyTorch installed.

## Evidence limits

Uses the upstream PyTorch helper with point and box references. Detection accuracy and custom kernels were outside scope. Counts include repeated comparisons. Formal E2/E3 qualification and performance evaluation remain open.

The replay supports a non-root account. Harness hashes, exit codes and numerical observations come from the local run. Structured records and log hashes omit host-specific paths.

Value assessment · 70.00/100 · 3/3/2/3/3 · workload, MACA gap, contribution, reuse, maintainability.
