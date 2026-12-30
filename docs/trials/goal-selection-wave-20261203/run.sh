#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname "$0")"
project=$1
attempt=${2:-01}
[[ "$attempt" == 01 || ( "$project" == nvbench && "$attempt" =~ ^0[23]$ ) ]] || exit 64
case "$project" in
    nvbench)
        commit=ee1dbedefbf892a63244b9fa17b5c06d61188d96
        archive_sha=bc87d3f8edfdedfb51cda5505d406f0da3a5451c00b3d864e5daf41455655613
        flags=(-DNVBench_ENABLE_NVML=OFF -DNVBench_ENABLE_CUPTI=OFF -DNVBench_ENABLE_EXAMPLES=ON)
        ;;
    ggnn)
        commit=2d03b36362bc824e37099092eabb95172ec18b64
        archive_sha=ffb90bb66970d303e2ea6ca985dfb4a95310b53927cd4f4ee1332093b44e9110
        flags=(-DGGNN_CUDA_ARCHITECTURES=80)
        ;;
    *) exit 64 ;;
esac
out=$PWD/$project-run-$attempt
mkdir "$out"
phase=inputs
finish() {
    local rc=$?
    printf '{"task_id":"%s-c500-20261203","run_id":"%s-c500-20261203-preflight-%s","upstream_commit":"%s","phase":"%s","exit_code":%d,"finished_at":"%s"}\n' \
        "$project" "$project" "$attempt" "$commit" "$phase" "$rc" "$(date -u +%FT%TZ)" > "$out/status.tmp"
    mv "$out/status.tmp" "$out/status.json"
    exit "$rc"
}
trap finish EXIT
printf '%s  %s.tar.gz\n' "$archive_sha" "$project" | sha256sum -c - > "$out/source.log"
mkdir "$out/source" "$out/toolchain"
tar -xzf "$project.tar.gz" -C "$out/source" --strip-components=1
export MACA_HOME=/opt/maca MACA_PATH=/opt/maca
cat "$MACA_HOME/Version.txt" > "$out/environment.log"
test "$(cat "$out/environment.log")" = Version:3.3.0.15
export PATH="/data/mxpilot/vllm-metax-0120-repro/venv/bin:/opt/maca/tools/cu-bridge/tools:/opt/conda/bin:$PATH"
export CUCC_TARGETS=xcore1000 CUCC_CMAKE_ENTRY=2 CUBRIDGE_HOME="$out/toolchain"
if [[ "$attempt" == 02 ]]; then
    flags+=("-DCMAKE_CUDA_HOST_COMPILER=$out/toolchain/cu-bridge/bin/c++")
fi
cmake_source=$out/source
if [[ "$attempt" == 03 ]]; then
    cmake_source=$out
    cp consumer.CMakeLists.txt "$out/CMakeLists.txt"
fi
phase=configure
rc=0
timeout -k 5 75 /opt/maca/tools/cu-bridge/tools/cmake_maca -S "$cmake_source" -B "$out/build" \
    -DCMAKE_CUDA_ARCHITECTURES=80 -DCMAKE_BUILD_TYPE=Release "${flags[@]}" > "$out/configure.log" 2>&1 || rc=$?
echo "$rc" > "$out/configure.rc"
test "$rc" -eq 0
test -s "$out/build/Makefile"
grep -q -- '-- Generating done' "$out/configure.log"
if [[ "$attempt" == 03 ]]; then
    phase=library
    rc=0
    timeout -k 5 90 /opt/maca/tools/cu-bridge/tools/cmake_maca --build "$out/build" \
        --target nvbench --parallel 3 > "$out/build.log" 2>&1 || rc=$?
    echo "$rc" > "$out/build.rc"
    test "$rc" -eq 0
    if grep -Eq '(^| )error:|Error [0-9]+$' "$out/build.log"; then exit 1; fi
    test -s "$out/build/lib/libnvbench.so"
fi
phase=complete
