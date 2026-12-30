# GPTQ · MetaX C550

[简体中文](README.zh-CN.md) · [English](README.md) · [Evaluation](EVALUATION.md) · [MXPilot](https://www.gitlink.org.cn/MXPilot/mxpilot)

**Quant3Linear three-bit weight unpacking and a small OPT inference pass**

Local paired replay · 2026-12-22  
The 1 required candidate runs recorded 1,714,176 element comparisons against CPU references with zero tolerance violations.Counts include repeated comparisons. Formal E2/E3 qualification and performance evaluation remain open.

> Covers the single-token path only.

## Verify the saved results first

Install Git and Python 3.10+. After cloning, this step needs no network, model or GPU.


```bash
git clone https://www.gitlink.org.cn/MXPilot/maca-gptq-df3acaba.git
cd maca-gptq-df3acaba
python3 -IB evaluate.py --verify
```


`VERIFIED` means the manifests and recorded checks agree. Inspect the [results](results.json) and [case table](EVALUATION.md).

## Prepare the patched source

[Apache-2.0](LICENSE) · [2d65066eeb06a5c9ff5184d8cebdf33662c67faf](https://github.com/IST-DASLab/gptq/tree/2d65066eeb06a5c9ff5184d8cebdf33662c67faf) · [Patch](candidate.diff)


```bash
curl --fail --location --proto "=https" --proto-redir "=https" https://codeload.github.com/IST-DASLab/gptq/tar.gz/2d65066eeb06a5c9ff5184d8cebdf33662c67faf -o upstream.tar.gz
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

- [quant.py](https://github.com/IST-DASLab/gptq/blob/2d65066eeb06a5c9ff5184d8cebdf33662c67faf/quant.py)
