# bitsandbytes · MetaX C550

[简体中文](README.zh-CN.md) · [English](README.md) · [Evaluation](bundle/EVALUATION.md) · [All projects](../README.md) · [MXPilot](../../README.en.md)

**NF4 quantization, Linear4bit inference and state reload**

Repeated local development checks · 2026-12-22  
The 2 required candidate runs recorded 311,104 element comparisons against CPU references with zero tolerance violations. Counts include repeated comparisons. Formal E2/E3 qualification and performance evaluation remain open.

> Non-nested NF4 only, block size 64, FP32 and 192×256 weights.

## Verify the saved results first

Install Git and Python 3.10+. After cloning, this step needs no network, model or GPU.

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot/projects/bitsandbytes
python3 -IB verify.py
cd bundle
python3 -IB evaluate.py --verify
```

`VERIFIED` means the manifests and recorded checks agree. Inspect the [results](bundle/results.json) and [case table](bundle/EVALUATION.md).

## Inspect the changes

The [original bundle](bundle/) contains the tests, pinned inputs, patch and measured results. The links below open the complete modified files. For a full checkout including unchanged upstream files, stay in `bundle/` and follow the next section.

- [`bitsandbytes/backends/default/ops.py`](adapted/bitsandbytes/backends/default/ops.py)
- [`bitsandbytes/backends/cuda/ops.py`](adapted/bitsandbytes/backends/cuda/ops.py)

## Prepare the patched source

[MIT](bundle/LICENSE) · [43bbf8bdef94f0120dba1a7180fd4baa9e077f04](https://github.com/bitsandbytes-foundation/bitsandbytes/tree/43bbf8bdef94f0120dba1a7180fd4baa9e077f04) · [Patch](bundle/candidate.diff)

```bash
curl --fail --location --proto "=https" --proto-redir "=https" https://codeload.github.com/bitsandbytes-foundation/bitsandbytes/tar.gz/43bbf8bdef94f0120dba1a7180fd4baa9e077f04 -o upstream.tar.gz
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

- [bitsandbytes/backends/default/ops.py](https://github.com/bitsandbytes-foundation/bitsandbytes/blob/43bbf8bdef94f0120dba1a7180fd4baa9e077f04/bitsandbytes/backends/default/ops.py)
- [bitsandbytes/backends/cuda/ops.py](https://github.com/bitsandbytes-foundation/bitsandbytes/blob/43bbf8bdef94f0120dba1a7180fd4baa9e077f04/bitsandbytes/backends/cuda/ops.py)

[Release checksums](release.json) · [Test scripts](bundle/tests/) · [Case records](bundle/records/)
