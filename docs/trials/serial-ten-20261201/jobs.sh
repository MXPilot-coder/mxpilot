#!/usr/bin/env bash
set -euo pipefail
job=$1
out=$2
root=$HOME/.local/share/mxpilot/ssh-batches
infra=/data/mxpilot/infra-wave-20261201-a
priority=/data/mxpilot/reassessment-20261201
second=/data/mxpilot/secondary-reassessment-20261201
python=/data/mxpilot/vllm-metax-0120-repro/venv/bin/python
model=/data/mxpilot/qwen3-06b-c1899de
export MACA_HOME=/opt/maca MACA_PATH=/opt/maca
export HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1
export LD_LIBRARY_PATH="/opt/maca/lib:/opt/maca/lib64${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export USE_PRECOMPILED_KERNEL=1
export VLLM_PLUGINS=metax,metax_A_patch,metax_enhanced_model,metax_enhanced_ops,metax_enhanced_quant_conf
gpu() { flock -w 55 "$root/gpu-acceptance.lock" "$@"; }

case "$job" in
  dynamo)
    source="$infra/dynamo-v080"
    test "$(git -C "$source" rev-parse HEAD)" = 115531a0c0bf58ff12df7ef7e69082d50fd4d707
    export PYTHONPATH="$infra/dynamo-deps"
    "$python" -m dynamo.vllm --help > "$out/worker-help.log" 2>&1 || { tail -16 "$out/worker-help.log"; exit 1; }
    args=(--model "$model" --tensor-parallel-size 1 --enforce-eager --max-model-len 1024 --gpu-memory-utilization 0.15)
    if grep -q -- '--discovery-backend' "$out/worker-help.log"; then
      args+=(--discovery-backend file)
    fi
    # A worker that remains alive without a verified output is an unresolved startup probe.
    timeout 110 flock -w 40 "$root/gpu-acceptance.lock" "$python" -m dynamo.vllm "${args[@]}" > "$out/worker.log" 2>&1
    ;;
  ctranslate2)
    src="$out/source"
    cp -a --reflink=auto "$infra/sdk-port/source" "$src"
    mkdir "$out/toolchain"
    git -C "$src" diff --binary > "$out/prior-port.patch"
    "$python" - "$src" <<'PY'
import re,sys
from pathlib import Path
root=Path(sys.argv[1])
for path in [root/"src/cuda/helpers.h", *sorted((root/"src/ops").glob("*gpu.cu"))]:
    before=path.read_text()
    after,count=re.subn(r"(?<!__host__ )__device__(\s+[^;{}\n]*(?:operator\s*\(\))\s*\()",r"__host__ __device__\1",before)
    if count:
        path.write_text(after)
        print(path.relative_to(root), count)
PY
    git -C "$src" diff --check
    git -C "$src" diff --binary > "$out/port.patch"
    export CUCC_TARGETS=xcore1000 CUCC_CMAKE_ENTRY=2 CUBRIDGE_HOME="$out/toolchain"
    export PATH="$(dirname "$python"):/opt/maca/tools/cu-bridge/tools:/opt/conda/bin:$PATH"
    cm=/opt/maca/tools/cu-bridge/tools/cmake_maca
    "$cm" -S "$src" -B "$out/build" -DWITH_CUDA=ON -DWITH_MKL=OFF -DWITH_CUDNN=OFF \
      -DBUILD_TESTS=OFF -DOPENMP_RUNTIME=COMP -DCMAKE_CUDA_ARCHITECTURES=80 -DCT2_MACA_SDK_ROOT=/opt/maca
    "$cm" --build "$out/build" --target ctranslate2 --parallel 6
    test -f "$out/build/libctranslate2.so"
    export LD_LIBRARY_PATH="$out/build:/opt/maca/tools/cu-bridge/lib:$LD_LIBRARY_PATH"
    g++ -O2 -std=c++17 -I"$src/include" -I"$out/build/include" "$infra/ctranslate2-accept.cc" \
      -L"$out/build" -lctranslate2 -o "$out/ct2-check"
    gpu "$out/ct2-check" "$src/tests/data/models/v2/aren-transliteration" cuda
    ;;
  lightllm)
    args=(--disable-pip-version-check --retries 1 --timeout 15 --target "$out/deps")
    timeout 70 "$python" -m pip install "${args[@]}" librosa==0.11.0
    project="$out/work"
    mkdir "$project"
    ln -s "$infra/lightllm-v110" "$project/lightllm-v110"
    PYTHONPATH="$out/deps:${PYTHONPATH:-}" gpu "$python" "$(dirname "$0")/lightllm-serving.py" "$project"
    ;;
  tei)
    src="$infra/build-wave/tei-clean"
    test "$(git -C "$src" rev-parse HEAD)" = 96053ddb5bb25d48283d0593597cf3b4a12e7bc5
    export RUSTUP_HOME="$out/rustup" CARGO_HOME="$out/cargo" CARGO_TARGET_DIR="$out/target"
    cd "$out"
    url=https://static.rust-lang.org/rustup/dist/x86_64-unknown-linux-gnu/rustup-init
    curl -fsSL --proto '=https' --connect-timeout 12 --max-time 130 "$url" -o rustup-init
    curl -fsSL --proto '=https' --connect-timeout 12 --max-time 30 "$url.sha256" -o rustup-init.sha256
    sha256sum -c rustup-init.sha256
    chmod 700 rustup-init
    ./rustup-init --no-modify-path --profile minimal --default-toolchain 1.92.0 -y
    cd "$src"
    "$CARGO_HOME/bin/cargo" +1.92.0 check --locked -p text-embeddings-backend-candle --features cuda
    ;;
  sglang)
    previous="$root/ssh_5a211f50-e71d-4635-ac00-b5ba9e9fbbc1"
    gpu "$previous/runtime/venv/bin/python" "$previous/artifacts/run_trial.py" \
      --model-dir "$model" --port 18177 --out "$out/trial" --deterministic
    ;;
  llama)
    previous="$root/ssh_81f29def-a0a5-4602-9da6-2712b29aea00"
    small="$HOME/.local/share/mxpilot/trials/llama-b6000/stories15M-q4_0.gguf"
    printf '%s  %s\n' 66967fbece6dbe97886593fdbb73589584927e29119ec31f08090732d1861739 "$small" | sha256sum -c -
    mkdir "$out/artifacts"
    cp "$previous/artifacts/migration.patch" "$out/artifacts/"
    gpu "$python" "$previous/artifacts/evaluate.py" "$previous/build/bin/llama-server" "$small" "$out/artifacts"
    ;;
  nanochat)
    eval="$priority/nanochat-replay/evaluate.py"
    source="$priority/nanochat-replay/attempt-1/patched"
    test -f "$source/nanochat/gpt.py"
    printf '%s  %s\n' 8b0173a40c3e6de3adfdc53943f430dcd135e03b981d0f638b3527c729285686 "$eval" | sha256sum -c -
    export NANOCHAT_DTYPE=float32
    for seed in 212 389; do
      sed -e "s/torch.manual_seed(212)/torch.manual_seed($seed)/" -e "s/\"seed\": 212/\"seed\": $seed/" "$eval" > "$out/evaluate-$seed.py"
      gpu /opt/conda/bin/python "$out/evaluate-$seed.py" "$source" "$out/seed-$seed.json"
    done
    ;;
  vllm)
    cache="$priority/cache-serving"
    wheel=/data/mxpilot/lmcache-preflight-20261130
    export PYTHONPATH="$wheel/wheel:$wheel/deps"
    "$python" -c 'import json,sys; p=json.load(open(sys.argv[1])); p["id"]="c500-long-prefix"; p["prompt_lengths"]=[1025,1537]; p["inputs_per_cell"]=4; p["scope"]="longer synthetic same-C500 cache comparison"; json.dump(p,open(sys.argv[2],"w"),indent=2)' "$cache/cache-plan.json" "$out/long-plan.json"
    gpu "$python" "$cache/benchmark_cache_serving.py" --model-dir "$model" --plan "$out/long-plan.json" --out "$out/trial"
    ;;
  mooncake)
    m=/data/mxpilot/mooncake-c500-20261130
    export LD_LIBRARY_PATH="$m/build/mooncake-common:$m/sysroot/usr/lib/x86_64-linux-gnu:$LD_LIBRARY_PATH"
    export PYTHONPATH="$m/build/mooncake-integration:$priority/cache-serving"
    share="$second/mooncake"
    gpu "$python" "$share/evaluate_mooncake_vllm.py" --model-dir "$model" --plan "$share/plan.json" --out "$out/trial"
    ;;
  xgrammar)
    export PYTHONPATH="$root/ssh_87b0d7f8-eff2-4830-b905-239ece990332/runtime:$root/ssh_58949d59-27b2-49b1-b7bb-952de0dd4c71/runtime:$priority/cache-serving"
    g="$second/structured"
    "$python" -c 'import json,sys; rows=json.load(open(sys.argv[1])); json.dump([r for r in rows if r["id"] in ("long_payload","invalid_schema")],open(sys.argv[2],"w"),ensure_ascii=False)' "$g/structured-fixtures.json" "$out/cases.json"
    gpu "$python" "$g/evaluate_structured_pair.py" --plan "$g/plan.json" --fixtures "$out/cases.json" --model-dir "$model" --out "$out/fallback.json"
    gpu "$python" "$g/evaluate_structured_pair.py" --native --plan "$g/plan.json" --fixtures "$out/cases.json" --model-dir "$model" --out "$out/native.json"
    "$python" -c 'import json,sys; rows=json.load(open(sys.argv[1]))["samples"]; assert all(r.get("semantic_pass") or r.get("rejected_before_generation") for r in rows)' "$out/fallback.json"
    ;;
  *) exit 2 ;;
esac
