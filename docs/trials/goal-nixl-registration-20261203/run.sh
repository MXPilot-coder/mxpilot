#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname "$0")"
attempt=$1
expected=$2
[[ "$attempt" =~ ^0[1-9]$ ]] || exit 64
out=$PWD/run-$attempt
mkdir "$out"
phase=inputs
finish() {
    local rc=$?
    printf '{"task_id":"nixl-c500-20261203","run_id":"nixl-c500-20261203-ucx-registration-%s","phase":"%s","exit_code":%d,"finished_at":"%s"}\n' \
        "$attempt" "$phase" "$rc" "$(date -u +%FT%TZ)" > "$out/status.tmp"
    mv "$out/status.tmp" "$out/status.json"
    exit "$rc"
}
trap finish EXIT
printf '%s  register.cpp\n' "$expected" | sha256sum -c - > "$out/inputs.log"
cat /opt/maca/Version.txt > "$out/environment.log"
test "$(cat "$out/environment.log")" = Version:3.3.0.15
export LD_LIBRARY_PATH=/opt/maca/ucx/lib:/opt/maca/lib:/opt/maca/lib64
export CUDA_VISIBLE_DEVICES=0 MACA_VISIBLE_DEVICES=0 UCX_TLS=maca_ipc,maca_copy,sm,self
/opt/maca/ucx/bin/ucx_info -v >> "$out/environment.log"
phase=build
timeout 30 g++ -O2 -std=c++17 -I/opt/maca/include -I/opt/maca/ucx/include register.cpp \
    -L/opt/maca/lib -L/opt/maca/lib64 -L/opt/maca/ucx/lib -lmcruntime -lucp -lucs \
    -o "$out/register" > "$out/build.log" 2>&1
test -x "$out/register"
phase=registration
lock="$HOME/.local/share/mxpilot/ssh-batches/gpu-acceptance.lock"
test -f "$lock"
timeout 50 flock -w 30 "$lock" "$out/register" > "$out/device.log" 2>&1
grep -q '^role=control memory=host ' "$out/device.log"
grep -q '^role=device memory=maca ' "$out/device.log"
phase=complete
