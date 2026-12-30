# WaveRNN · MetaX C550

[简体中文](README.zh-CN.md) · [English](README.md) · [Evaluation](bundle/EVALUATION.md) · [All projects](../README.md) · [MXPilot](../../README.en.md)

**Mel upsampling, dual-GRU generation, mixture sampling and PCM checks**

Repeated local development checks · 2026-12-22  
The 2 required candidate runs recorded 89,968 element comparisons against CPU references with zero tolerance violations. Counts include repeated comparisons. Formal E2/E3 qualification and performance evaluation remain open.

> Checks FP32 values and crossfade boundaries. Perceptual quality is unknown.

## Verify the saved results first

Install Git and Python 3.10+. After cloning, this step needs no network, model or GPU.

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot/projects/wavernn
python3 -IB verify.py
cd bundle
python3 -IB evaluate.py --verify
```

`VERIFIED` means the manifests and recorded checks agree. Inspect the [results](bundle/results.json) and [case table](bundle/EVALUATION.md).

## Inspect the changes

The [original bundle](bundle/) contains the tests, pinned inputs, patch and measured results. The links below open the complete modified files. For a full checkout including unchanged upstream files, stay in `bundle/` and follow the next section.

- [`models/fatchord_version.py`](adapted/models/fatchord_version.py)

## Prepare the patched source

[MIT](bundle/LICENSE) · [83c08fdcd625be56244f4145f41500468974b144](https://github.com/fatchord/WaveRNN/tree/83c08fdcd625be56244f4145f41500468974b144) · [Patch](bundle/candidate.diff)

```bash
curl --fail --location --proto "=https" --proto-redir "=https" https://codeload.github.com/fatchord/WaveRNN/tar.gz/83c08fdcd625be56244f4145f41500468974b144 -o upstream.tar.gz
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

- [models/fatchord_version.py](https://github.com/fatchord/WaveRNN/blob/83c08fdcd625be56244f4145f41500468974b144/models/fatchord_version.py)

[Release checksums](release.json) · [Test scripts](bundle/tests/) · [Case records](bundle/records/)
