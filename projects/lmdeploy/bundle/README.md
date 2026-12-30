# LMDeploy · MetaX C550

[简体中文](README.zh-CN.md) · [English](README.md) · [Evaluation](EVALUATION.md) · [MXPilot](https://www.gitlink.org.cn/MXPilot/mxpilot)

**Paged cache writes, prefill and causal attention decoding**

Local paired replay · 2026-12-22  
The 1 required candidate runs recorded 7,441,836 element comparisons against CPU references with zero tolerance violations.Counts include repeated comparisons. Formal E2/E3 qualification and performance evaluation remain open.

> Tests the fallback when dlinfer is unavailable. No server was launched.

## Verify the saved results first

Install Git and Python 3.10+. After cloning, this step needs no network, model or GPU.


```bash
git clone https://www.gitlink.org.cn/MXPilot/maca-lmdeploy-bab0399b.git
cd maca-lmdeploy-bab0399b
python3 -IB evaluate.py --verify
```


`VERIFIED` means the manifests and recorded checks agree. Inspect the [results](results.json) and [case table](EVALUATION.md).

## Prepare the patched source

[Apache-2.0](LICENSE) · [ac6932f514661a842ea5a4c8f16a287fc8f9a6ca](https://github.com/InternLM/lmdeploy/tree/ac6932f514661a842ea5a4c8f16a287fc8f9a6ca) · [Patch](candidate.diff)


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


Each successful case prints `REPLAY_OK`. The requirements list contains only extra wheels. Check [environment.json](environment.json) for the base environment.

## Upstream files changed by this patch

- [lmdeploy/pytorch/backends/dlinfer/maca/op_backend.py](https://github.com/InternLM/lmdeploy/blob/ac6932f514661a842ea5a4c8f16a287fc8f9a6ca/lmdeploy/pytorch/backends/dlinfer/maca/op_backend.py)
- [lmdeploy/pytorch/backends/dlinfer/attention.py](https://github.com/InternLM/lmdeploy/blob/ac6932f514661a842ea5a4c8f16a287fc8f9a6ca/lmdeploy/pytorch/backends/dlinfer/attention.py)
