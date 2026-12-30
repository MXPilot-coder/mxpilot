# LMDeploy · MetaX C550

[简体中文](README.zh-CN.md) · [English](README.md) · [Evaluation](bundle/EVALUATION.md) · [All projects](../README.md) · [MXPilot](../../README.en.md)

**Paged cache writes, prefill and causal attention decoding**

Local paired replay · 2026-12-22  
The required candidate run recorded 7,441,836 element comparisons against CPU references with zero tolerance violations. Counts include repeated comparisons. Formal E2/E3 qualification and performance evaluation remain open.

> Tests the fallback when dlinfer is unavailable. No server was launched.

## Verify the saved results first

Install Git and Python 3.10+. After cloning, this step needs no network, model or GPU.

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot/projects/lmdeploy
python3 -IB verify.py
cd bundle
python3 -IB evaluate.py --verify
```

`VERIFIED` means the manifests and recorded checks agree. Inspect the [results](bundle/results.json) and [case table](bundle/EVALUATION.md).

## Inspect the changes

The [original bundle](bundle/) contains the tests, pinned inputs, patch and measured results. The links below open the complete modified files. For a full checkout including unchanged upstream files, stay in `bundle/` and follow the next section.

- [`lmdeploy/pytorch/backends/dlinfer/maca/op_backend.py`](adapted/lmdeploy/pytorch/backends/dlinfer/maca/op_backend.py)
- [`lmdeploy/pytorch/backends/dlinfer/attention.py`](adapted/lmdeploy/pytorch/backends/dlinfer/attention.py)

## Prepare the patched source

[Apache-2.0](bundle/LICENSE) · [ac6932f514661a842ea5a4c8f16a287fc8f9a6ca](https://github.com/InternLM/lmdeploy/tree/ac6932f514661a842ea5a4c8f16a287fc8f9a6ca) · [Patch](bundle/candidate.diff)

```bash
curl --fail --location --proto "=https" --proto-redir "=https" https://codeload.github.com/InternLM/lmdeploy/tar.gz/ac6932f514661a842ea5a4c8f16a287fc8f9a6ca -o upstream.tar.gz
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

- [lmdeploy/pytorch/backends/dlinfer/maca/op_backend.py](https://github.com/InternLM/lmdeploy/blob/ac6932f514661a842ea5a4c8f16a287fc8f9a6ca/lmdeploy/pytorch/backends/dlinfer/maca/op_backend.py)
- [lmdeploy/pytorch/backends/dlinfer/attention.py](https://github.com/InternLM/lmdeploy/blob/ac6932f514661a842ea5a4c8f16a287fc8f9a6ca/lmdeploy/pytorch/backends/dlinfer/attention.py)

[Release checksums](release.json) · [Test scripts](bundle/tests/) · [Case records](bundle/records/)
