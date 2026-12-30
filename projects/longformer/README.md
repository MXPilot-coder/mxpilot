# Longformer · MetaX C550

[简体中文](README.zh-CN.md) · [English](README.md) · [Evaluation](bundle/EVALUATION.md) · [All projects](../README.md) · [MXPilot](../../README.en.md)

**Local and global attention with dilated window products and gradients**

Local review with independent fixtures · 2026-12-28  
The 5 required candidate runs recorded 665,154 element comparisons against CPU references with zero tolerance violations. Counts include repeated comparisons. Formal E2/E3 qualification and performance evaluation remain open.

> Load the source modules directly. Package import still fails on transformers.modeling_bart. The revised operator test requires contiguous inputs after the first run failed.

## Verify the saved results first

Install Git and Python 3.10+. After cloning, this step needs no network, model or GPU.

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot/projects/longformer
python3 -IB verify.py
cd bundle
python3 -IB evaluate.py --verify
```

`VERIFIED` means the manifests and recorded checks agree. Inspect the [results](bundle/results.json) and [case table](bundle/EVALUATION.md).

## Inspect the changes

The [original bundle](bundle/) contains the tests, pinned inputs, patch and measured results. The links below open the complete modified files. For a full checkout including unchanged upstream files, stay in `bundle/` and follow the next section.

- [`longformer/longformer.py`](adapted/longformer/longformer.py)
- [`longformer/diagonaled_mm_tvm.py`](adapted/longformer/diagonaled_mm_tvm.py)

## Prepare the patched source

[Apache-2.0](bundle/LICENSE) · [caefee668e39cacdece7dd603a0bebf24df6d8ca](https://github.com/allenai/longformer/tree/caefee668e39cacdece7dd603a0bebf24df6d8ca) · [Patch](bundle/candidate.diff)

```bash
curl --fail --location --proto "=https" --proto-redir "=https" https://codeload.github.com/allenai/longformer/tar.gz/caefee668e39cacdece7dd603a0bebf24df6d8ca -o upstream.tar.gz
python3 -IB evaluate.py --check-patch --archive upstream.tar.gz
python3 -IB evaluate.py --export patched-src --archive upstream.tar.gz
```

Export writes to a new directory. The test runner uses separate temporary trees. It leaves your working checkout untouched.

## Replay on C550

The recorded setup used one MetaX C550 slice, MACA 3.10.2.6, PyTorch 2.10.0+metax3.10.2.6 and Python 3.12. Use a Linux account without root privileges on a MetaX PyTorch installation. Keep vendor packages available in a fresh virtual environment.

```bash
python3.12 -m venv --system-site-packages .venv
. .venv/bin/activate
python3 -m pip install --only-binary=:all: --no-deps --require-hashes -r requirements.txt
python3 -IB evaluate.py --run --archive upstream.tar.gz
```

Each successful case prints `REPLAY_OK`. The requirements list contains only extra wheels. Check [environment.json](bundle/environment.json) for the base environment.

## Compare with the original files

- [longformer/longformer.py](https://github.com/allenai/longformer/blob/caefee668e39cacdece7dd603a0bebf24df6d8ca/longformer/longformer.py)
- [longformer/diagonaled_mm_tvm.py](https://github.com/allenai/longformer/blob/caefee668e39cacdece7dd603a0bebf24df6d8ca/longformer/diagonaled_mm_tvm.py)

[Release checksums](release.json) · [Test scripts](bundle/tests/) · [Case records](bundle/records/)

[Standalone repository](https://github.com/MXPilot-coder/longformer-maca)
