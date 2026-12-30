#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname "$0")"
root=$PWD
attempt=$1
holdout=${2:-}
out=$root/$attempt
mkdir "$out"
started=$(date -u +%FT%TZ)
release=0a75b512cbc53e2a6149988ab45f255abe088437
upstream=68c4943be1eeabd18561ac6704b6043459d6fa40
finish() {
    rc=$?
    printf '{"task_id":"maca-infra-expansion-20261202-a/litserve","attempt":"%s","started_at":"%s","finished_at":"%s","release":"%s","exit_code":%s}\n' \
        "$attempt" "$started" "$(date -u +%FT%TZ)" "$release" "$rc" > "$out/status.tmp"
    mv "$out/status.tmp" "$out/status.json"
    exit "$rc"
}
trap finish EXIT
archive=/data/mxpilot/maca-infra-expansion-20261202-a/litserve-source.tar.gz
test "$(gzip -dc "$root/release.tar.gz" | { git get-tar-commit-id; cat >/dev/null; })" = "$release"
test "$(gzip -dc "$archive" | { git get-tar-commit-id; cat >/dev/null; })" = "$upstream"
test "$(cat /opt/maca/Version.txt)" = Version:3.3.0.15
mkdir "$out/release" "$out/original" "$out/result"
tar -xzf "$root/release.tar.gz" -C "$out/release"
tar -xzf "$archive" -C "$out/original"
python=/data/mxpilot/vllm-metax-0120-repro/venv/bin/python
cd "$out/release"
"$python" - <<'PY'
import hashlib
import json
from pathlib import Path

manifest = json.loads(Path('mxpilot-manifest.json').read_text())
for file in manifest['files']:
    content = Path(file['path']).read_bytes()
    assert len(content) == file['size_bytes']
    assert hashlib.sha256(content).hexdigest() == file['sha256'], file['path']
assessment = json.loads(Path('assessment.json').read_text())
print(json.dumps({'manifest_sha256':manifest['manifest_sha256'],'assessed_plan_sha256':assessment['result']['plan_sha256'],
                  'files_verified':len(manifest['files'])}), flush=True)
PY
cp -a "$out/original" "$out/patched"
sed -i 's/\r$//' "$out/patched/src/litserve/connector.py"
(cd "$out/patched" && git apply --check "$out/release/litserve-maca.patch" && git apply "$out/release/litserve-maca.patch")
export MACA_HOME=/opt/maca MACA_PATH=/opt/maca
export LD_LIBRARY_PATH="/opt/maca/lib:/opt/maca/lib64${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1
export PYTHONPATH="$out/patched/src"
assets=/data/mxpilot/maca-sprint-20261202-a
plan=banking77/litserve-classifier-plan.json
if [[ -n $holdout ]]; then
    plan=$root/holdout-plan.json
    printf '%s  %s\n' "$holdout" "$plan" | sha256sum --check -
fi
timeout 225 flock -w 55 "$HOME/.local/share/mxpilot/ssh-batches/gpu-acceptance.lock" \
  "$python" banking77/evaluate-classifier.py --plan "$plan" --data "$assets/banking77-test.parquet" \
  --model "$assets/banking77-model" --fixture workload.json --patch litserve-maca.patch --original "$out/original/src" \
  --patched "$out/patched/src" --existing-evaluator "$out/release/evaluate.py" --out "$out/result/evaluation.json"
