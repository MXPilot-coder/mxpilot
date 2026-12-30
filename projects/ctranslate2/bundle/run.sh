#!/usr/bin/env bash
set -uo pipefail

bundle=$(realpath "${1:?usage: run.sh <bundle.tar.gz> [workdir]}")
work=$(realpath -m "${2:-/data/mxpilot/ctranslate2-c550-e2-20261212-r2}")
runner_source=$(realpath "${BASH_SOURCE[0]}")
if [ -r /etc/profile ]; then . /etc/profile; fi
export PATH="/opt/conda/bin:/opt/maca/tools/cu-bridge/tools:$PATH"
export LD_LIBRARY_PATH="/opt/maca/lib:/opt/maca/lib64:/opt/maca/tools/cu-bridge/lib:/opt/maca/ompi/lib:/opt/maca/ucx/lib:${LD_LIBRARY_PATH:-}"
mkdir -p "$work"
mkdir -p "$HOME/.local/share/mxpilot/ssh-batches"
exec 9>>"$HOME/.local/share/mxpilot/ssh-batches/gpu-acceptance.lock"
flock -w 180 9 || exit 75

mkdir -p "$work/package" "$work/results"
tar -xzf "$bundle" -C "$work/package" --strip-components=1
pkg="$work/package"
src="$pkg/source"
result="$work/results"

set +e
timeout -k 8 35 mx-smi -L >"$result/device.txt" 2>&1
device_rc=$?
cp /opt/maca/Version.txt "$result/maca-version.txt" 2>/dev/null
python3 - <<'PY' >"$result/framework.json" 2>&1
import json,torch
p={"torch":torch.__version__,"cuda":torch.version.cuda,"maca":getattr(torch.version,"maca",None),
   "cuda_available":torch.cuda.is_available()}
if p["cuda_available"]:
    p["device_name"]=torch.cuda.get_device_name(0)
    p["visible_memory_bytes"]=torch.cuda.get_device_properties(0).total_memory
print(json.dumps(p))
PY
framework_rc=$?

python3 - "$pkg" "$result/package-verification.json" "$runner_source" <<'PY'
import hashlib,json,pathlib,subprocess,sys
pkg=pathlib.Path(sys.argv[1]); report=pathlib.Path(sys.argv[2]); executing_runner=pathlib.Path(sys.argv[3])
inventory=json.loads((pkg/'inventory.json').read_bytes())
plan=json.loads((pkg/'plan.json').read_bytes())
test_suite=json.loads((pkg/'inputs/test-suite.json').read_bytes())
errors=[]
for name,entry in inventory['files'].items():
    path=pkg/name
    if not path.is_file(): errors.append({'file':name,'error':'missing'}); continue
    h=hashlib.sha256(path.read_bytes()).hexdigest()
    if h!=entry['sha256'] or path.stat().st_size!=entry['size']:
        errors.append({'file':name,'error':'digest_or_size_mismatch'})
tree=json.loads((pkg/'inputs/source-tree.json').read_bytes())
source=pkg/'source'
source_errors=[]
for name,entry in tree['entries'].items():
    if entry['mode']!='100644' and entry['mode']!='100755': continue
    path=source/name
    if not path.is_file(): source_errors.append({'file':name,'error':'missing'});continue
    got=subprocess.check_output(['git','hash-object','--stdin'],input=path.read_bytes()).decode().strip()
    if got!=entry['git_blob_sha1']:source_errors.append({'file':name,'error':'upstream_blob_mismatch'})
patch=pkg/'inputs/ctranslate2-port.patch'
patch_sha=hashlib.sha256(patch.read_bytes()).hexdigest()
if patch_sha!=plan['port_patch_sha256']:errors.append({'file':'inputs/ctranslate2-port.patch','error':'patch_digest_mismatch'})
runner=pkg/'inputs/ctranslate2-c550-run.sh'
runner_sha=hashlib.sha256(runner.read_bytes()).hexdigest()
if runner_sha!=plan['acceptance_runner_sha256']:errors.append({'file':'inputs/ctranslate2-c550-run.sh','error':'runner_digest_mismatch'})
if test_suite.get('acceptance_runner',{}).get('sha256')!=runner_sha:
    errors.append({'file':'inputs/test-suite.json','error':'test_suite_runner_digest_mismatch'})
executing_runner_sha=hashlib.sha256(executing_runner.read_bytes()).hexdigest()
if executing_runner_sha!=runner_sha:errors.append({'file':'executing-runner','error':'executing_runner_digest_mismatch'})
runtime_plan=pkg/'inputs'/test_suite['runtime_plan']['path']
runtime_plan_sha=hashlib.sha256(runtime_plan.read_bytes()).hexdigest()
if runtime_plan_sha!=test_suite['runtime_plan']['sha256']:
    errors.append({'file':str(runtime_plan.relative_to(pkg)),'error':'runtime_plan_digest_mismatch'})
if runtime_plan.read_bytes()!=(pkg/'plan.json').read_bytes():
    errors.append({'file':'plan.json','error':'runtime_plan_content_mismatch'})
suite_id=test_suite.get('run',{}).get('id')
if suite_id!=plan.get('run_id'):
    errors.append({'file':'inputs/test-suite.json','error':'run_label_mismatch'})
if test_suite.get('source',{}).get('commit')!=plan.get('upstream_commit'):
    errors.append({'file':'inputs/test-suite.json','error':'upstream_commit_mismatch'})
fixture_source=pkg/'inputs/ctranslate2-fixture.cc'
fixture_source_sha=hashlib.sha256(fixture_source.read_bytes()).hexdigest()
if fixture_source_sha!=plan['fixture_source_sha256']:errors.append({'file':'inputs/ctranslate2-fixture.cc','error':'fixture_source_digest_mismatch'})
if test_suite.get('fixture_source',{}).get('sha256')!=fixture_source_sha:
    errors.append({'file':'inputs/test-suite.json','error':'test_suite_fixture_digest_mismatch'})
holdout_generator=pkg/'inputs/generate-holdout.py'
holdout_generator_sha=hashlib.sha256(holdout_generator.read_bytes()).hexdigest()
if holdout_generator_sha!=plan['holdout_generator_sha256']:
    errors.append({'file':'inputs/generate-holdout.py','error':'holdout_generator_digest_mismatch'})
if test_suite.get('holdout_generator',{}).get('sha256')!=holdout_generator_sha:
    errors.append({'file':'inputs/test-suite.json','error':'test_suite_holdout_generator_digest_mismatch'})
holdout_command=[sys.executable,str(holdout_generator),'--plan',str(pkg/'plan.json'),
                 '--holdout',str(pkg/'inputs/ctranslate2-holdout.json'),
                 '--vocabulary',str(pkg/'fixtures/models/v2/aren-transliteration/source_vocabulary.txt')]
holdout_run=subprocess.run(holdout_command,check=False,capture_output=True,text=True)
try: holdout_selection=json.loads(holdout_run.stdout)
except Exception: holdout_selection={'matches_frozen_holdout':False,'stdout':holdout_run.stdout[-1000:],
                                    'stderr':holdout_run.stderr[-1000:]}
if holdout_run.returncode!=0 or not holdout_selection.get('matches_frozen_holdout'):
    errors.append({'file':'inputs/ctranslate2-holdout.json','error':'holdout_generation_mismatch'})
expected_holdout=''.join('\t'.join(tokens)+'\n' for tokens in holdout_selection.get('prompts',[])).encode('utf-8')
holdout_fixture=pkg/'fixtures/holdout.tsv'
holdout_fixture_matches=holdout_fixture.is_file() and holdout_fixture.read_bytes()==expected_holdout
if not holdout_fixture_matches:
    errors.append({'file':'fixtures/holdout.tsv','error':'generated_holdout_fixture_mismatch'})
fixture=pkg/'fixtures/models/v2/aren-transliteration'
asset_errors=[]
for name,expected in plan['model_asset_sha256'].items():
    actual=hashlib.sha256((fixture/name).read_bytes()).hexdigest()
    if actual!=expected:asset_errors.append(name)
result={'passed':not errors and not source_errors and not asset_errors,
        'inventory_files':len(inventory['files']),'inventory_errors':errors,
        'upstream_blob_count':len(tree['entries']),'upstream_blob_errors':source_errors,
        'model_asset_errors':asset_errors,'patch_sha256':patch_sha,
        'acceptance_runner_sha256':runner_sha,'fixture_source_sha256':fixture_source_sha,
        'executing_runner_sha256':executing_runner_sha,'test_suite_sha256':hashlib.sha256((pkg/'inputs/test-suite.json').read_bytes()).hexdigest(),
        'runtime_plan_sha256':runtime_plan_sha,'suite_run_label':suite_id,'plan_run_label':plan.get('run_id'),
        'holdout_generator_sha256':holdout_generator_sha,'holdout_selection':holdout_selection,
        'holdout_fixture_matches_selection':holdout_fixture_matches,
        'source_commit':tree['commit'],'source_tree_sha1':tree['tree_sha1']}
report.write_text(json.dumps(result,indent=2)+'\n')
raise SystemExit(not result['passed'])
PY
verify_rc=$?

export MACA_HOME=/opt/maca MACA_PATH=/opt/maca
export LD_LIBRARY_PATH="/opt/maca/lib:/opt/maca/lib64:/opt/maca/tools/cu-bridge/lib:/opt/maca/ompi/lib:/opt/maca/ucx/lib:${LD_LIBRARY_PATH:-}"
export CUCC_TARGETS=xcore1000 CUCC_CMAKE_ENTRY=2 CUBRIDGE_HOME="$work/toolchain"
export MACA_VISIBLE_DEVICES='' CUDA_VISIBLE_DEVICES=''
bridge=/opt/maca/tools/cu-bridge/tools/cmake_maca
options=(-DWITH_MKL=OFF -DWITH_OPENBLAS=ON -DWITH_CUDNN=OFF -DOPENMP_RUNTIME=COMP
         -DBUILD_CLI=OFF -DBUILD_TESTS=OFF -DCMAKE_CUDA_ARCHITECTURES=80
         -DCT2_MACA_SDK_ROOT=/opt/maca)

# Preserve an unmodified upstream GPU diagnostic on the same installed stack.
git -C "$src" init -q
git -C "$src" -c user.name=MXPilot -c user.email=mxpilot@local add -A
git -C "$src" -c user.name=MXPilot -c user.email=mxpilot@local commit -qm "Pinned upstream source archive"
cp -a --reflink=auto "$src" "$work/source-stock"
timeout -k 8 180 "$bridge" -S "$work/source-stock" -B "$work/stock-gpu" "${options[@]}" \
  -DWITH_CUDA=ON >"$result/stock-configure.log" 2>&1
stock_configure_rc=$?
stock_bridge_build_rc=125
if [ "$stock_configure_rc" -eq 0 ]; then
  timeout -k 8 600 "$bridge" --build "$work/stock-gpu" --target ctranslate2 --parallel 8 >"$result/stock-build.log" 2>&1
  stock_bridge_build_rc=$?
  if [ "$stock_bridge_build_rc" -eq 0 ] \
      && ! grep -Fq '[100%] Built target ctranslate2' "$result/stock-build.log"; then
    stock_build_rc=1
  else
    stock_build_rc=$stock_bridge_build_rc
  fi
else stock_build_rc=125; fi

cp -a --reflink=auto "$src" "$work/source-candidate"
git -C "$work/source-candidate" apply --ignore-space-change --check "$pkg/inputs/ctranslate2-port.patch" >"$result/patch-check.log" 2>&1
patch_check_rc=$?
if [ "$patch_check_rc" -eq 0 ]; then
  git -C "$work/source-candidate" apply --ignore-space-change "$pkg/inputs/ctranslate2-port.patch" >"$result/patch-apply.log" 2>&1
  patch_apply_rc=$?
else patch_apply_rc=125; fi
timeout -k 8 180 "$bridge" -S "$work/source-candidate" -B "$work/candidate-gpu" "${options[@]}" \
  -DWITH_CUDA=ON >"$result/candidate-configure.log" 2>&1
candidate_configure_rc=$?
candidate_bridge_build_rc=125
if [ "$candidate_configure_rc" -eq 0 ]; then
  timeout -k 12 1200 "$bridge" --build "$work/candidate-gpu" --target ctranslate2 --parallel 8 >"$result/candidate-build.log" 2>&1
  candidate_bridge_build_rc=$?
  if [ "$candidate_bridge_build_rc" -eq 0 ] \
      && ! grep -Fq '[100%] Built target ctranslate2' "$result/candidate-build.log"; then
    candidate_build_rc=1
  else
    candidate_build_rc=$candidate_bridge_build_rc
  fi
else candidate_build_rc=125; fi

# Build the stock CPU oracle with the upstream test target enabled.
timeout -k 8 180 cmake -S "$src" -B "$work/cpu" -G Ninja "${options[@]}" \
  -DWITH_CUDA=OFF -DBUILD_TESTS=ON >"$result/cpu-configure.log" 2>&1
cpu_configure_rc=$?
if [ "$cpu_configure_rc" -eq 0 ]; then
  timeout -k 8 900 cmake --build "$work/cpu" --target ctranslate2_test --parallel 8 >"$result/cpu-build.log" 2>&1
  cpu_build_rc=$?
else cpu_build_rc=125; fi
test_filter='OpTest.Transpose1D:OpTest.Squeeze:OpTest.Unsqueeze:OpTest.GemmInt16:OpTest.QuantizeINT16:TranslatorTest/ModelVariantTest.Transliteration/v2_aren_transliteration:TranslatorTest/SearchVariantTest.TranslateBatch/GreedySearch'
if [ "$cpu_build_rc" -eq 0 ]; then
  timeout -k 8 180 "$work/cpu/tests/ctranslate2_test" --gtest_filter="$test_filter" "$pkg/fixtures" >"$result/cpu-tests.log" 2>&1
  cpu_tests_rc=$?
else cpu_tests_rc=125; fi

fixture="$pkg/fixtures/models/v2/aren-transliteration"
g++ -O2 -std=c++17 -I"$work/source-candidate/include" -I"$work/candidate-gpu/include" \
  "$pkg/inputs/ctranslate2-fixture.cc" -L"$work/candidate-gpu" -lctranslate2 -o "$work/gpu-fixture" >"$result/gpu-fixture-link.log" 2>&1
fixture_link_rc=$?
g++ -O2 -std=c++17 -I"$work/source-candidate/include" -I"$work/cpu/include" \
  "$pkg/inputs/ctranslate2-fixture.cc" -L"$work/cpu" -lctranslate2 -o "$work/cpu-fixture" >"$result/cpu-fixture-link.log" 2>&1
cpu_fixture_link_rc=$?

export MACA_VISIBLE_DEVICES=0 CUDA_VISIBLE_DEVICES=0
export LD_LIBRARY_PATH="$work/cpu:$LD_LIBRARY_PATH"
for suite in reference holdout; do
  "$work/cpu-fixture" "$fixture" cpu "$pkg/fixtures/$suite.tsv" single 1 0 >"$result/$suite-cpu.tsv" 2>"$result/$suite-cpu.stderr"
  echo $? >"$result/$suite-cpu.rc"
done
"$work/cpu-fixture" "$fixture" cpu "$pkg/fixtures/gold.tsv" single 1 0 >"$result/gold-cpu.tsv" 2>"$result/gold-cpu.stderr"
gold_cpu_rc=$?
"$work/cpu-fixture" "$fixture" cpu "$pkg/fixtures/batch.tsv" batch 1 0 >"$result/batch-cpu.tsv" 2>"$result/batch-cpu.stderr"
batch_cpu_rc=$?
ldd "$work/cpu-fixture" >"$result/cpu-fixture-ldd.txt" 2>&1
export LD_LIBRARY_PATH="$work/candidate-gpu:$LD_LIBRARY_PATH"
"$work/gpu-fixture" "$fixture" gpu "$pkg/fixtures/reference.tsv" single 1 10 >"$result/reference-gpu.tsv" 2>"$result/reference-gpu.stderr" &
gpu_pid=$!
sleep 0.8
{
  ps -p "$gpu_pid" -o pid,comm,args
  ls -l "/proc/$gpu_pid/fd"
  grep 'libctranslate2' "/proc/$gpu_pid/maps"
  mx-smi --show-process
} >"$result/gpu-process.txt" 2>&1
wait "$gpu_pid"
reference_gpu_rc=$?
"$work/gpu-fixture" "$fixture" gpu "$pkg/fixtures/holdout.tsv" single 1 12 >"$result/holdout-gpu.tsv" 2>"$result/holdout-gpu.stderr" &
gpu_pid=$!
sleep 0.8
{
  ps -p "$gpu_pid" -o pid,comm,args
  ls -l "/proc/$gpu_pid/fd"
  grep 'libctranslate2' "/proc/$gpu_pid/maps"
  mx-smi --show-process
} >>"$result/gpu-process.txt" 2>&1
wait "$gpu_pid"
holdout_gpu_rc=$?
"$work/gpu-fixture" "$fixture" gpu "$pkg/fixtures/gold.tsv" single 1 0 >"$result/gold-gpu.tsv" 2>"$result/gold-gpu.stderr"
gold_gpu_rc=$?
"$work/gpu-fixture" "$fixture" gpu "$pkg/fixtures/batch.tsv" batch 1 0 >"$result/batch-gpu.tsv" 2>"$result/batch-gpu.stderr"
batch_gpu_rc=$?
ldd "$work/gpu-fixture" >"$result/gpu-fixture-ldd.txt" 2>&1
"$work/gpu-fixture" "$work/missing-model" gpu "$pkg/fixtures/gold.tsv" single 1 0 >"$result/negative.log" 2>&1
negative_rc=$?
readelf -S "$work/candidate-gpu/libctranslate2.so" >"$result/library-sections.txt" 2>&1
readelf -d "$work/candidate-gpu/libctranslate2.so" >"$result/library-dynamic.txt" 2>&1
sha256sum "$work/candidate-gpu/libctranslate2.so" "$work/gpu-fixture" >"$result/binary-sha256.txt"
git -C "$work/source-candidate" diff --binary >"$result/applied-delta.patch"
sha256sum "$result/applied-delta.patch" >"$result/applied-delta.sha256"

python3 - "$work" "$pkg" "$result" "$bundle" "$verify_rc" "$device_rc" "$framework_rc" \
  "$stock_configure_rc" "$stock_build_rc" "$stock_bridge_build_rc" "$patch_check_rc" "$patch_apply_rc" \
  "$candidate_configure_rc" "$candidate_build_rc" "$candidate_bridge_build_rc" "$cpu_configure_rc" "$cpu_build_rc" \
  "$cpu_tests_rc" "$fixture_link_rc" "$cpu_fixture_link_rc" "$reference_gpu_rc" \
  "$holdout_gpu_rc" "$negative_rc" "$gpu_pid" "$gold_cpu_rc" "$gold_gpu_rc" \
  "$batch_cpu_rc" "$batch_gpu_rc" <<'PY'
import hashlib,json,os,pathlib,re,subprocess,sys
work,pkg,out,bundle=map(pathlib.Path,sys.argv[1:5]);rc=list(map(int,sys.argv[5:]))
(verify_rc,device_rc,framework_rc,stock_configure_rc,stock_build_rc,stock_bridge_build_rc,patch_check_rc,patch_apply_rc,
 candidate_configure_rc,candidate_build_rc,candidate_bridge_build_rc,cpu_configure_rc,cpu_build_rc,cpu_tests_rc,fixture_link_rc,
 cpu_fixture_link_rc,reference_gpu_rc,holdout_gpu_rc,negative_rc,gpu_pid,gold_cpu_rc,gold_gpu_rc,
 batch_cpu_rc,batch_gpu_rc)=rc
plan=json.loads((pkg/'plan.json').read_bytes())
def read_json(path):
    try:return json.loads(path.read_bytes())
    except Exception:return {}
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else None
def same(name):return (out/f'{name}-cpu.tsv').read_bytes()==(out/f'{name}-gpu.tsv').read_bytes()
def rows(name):
    result=[]
    for line in (out/f'{name}-gpu.tsv').read_text('utf-8').splitlines():
        row=line.split('\t');result.append(row[1:])
    return result
holdout_rows=rows('holdout') if (out/'holdout-gpu.tsv').exists() else []
verification=read_json(out/'package-verification.json')
test_suite=read_json(pkg/'inputs/test-suite.json')
runtime_plan_path=pkg/'inputs'/test_suite.get('runtime_plan',{}).get('path','')
runtime_plan_sha=sha(runtime_plan_path) if runtime_plan_path.is_file() else None
device=(out/'device.txt').read_text(errors='replace') if (out/'device.txt').exists() else ''
sdk=(out/'maca-version.txt').read_text(errors='replace').strip() if (out/'maca-version.txt').exists() else ''
framework=read_json(out/'framework.json')
proc=(out/'gpu-process.txt').read_text(errors='replace') if (out/'gpu-process.txt').exists() else ''
negative=(out/'negative.log').read_text(errors='replace') if (out/'negative.log').exists() else ''
stock_log='\n'.join((out/name).read_text(errors='replace') for name in ['stock-configure.log','stock-build.log'] if (out/name).exists())
sections=(out/'library-sections.txt').read_text(errors='replace') if (out/'library-sections.txt').exists() else ''
report={
 'schema_version':1,'project':'opennmt/ctranslate2','run_id':work.parent.name,
 'provenance':{'plan_run_label':plan.get('run_id'),'test_suite_run_label':test_suite.get('run',{}).get('id'),
               'executing_run_id_source':'remote_work_directory_parent_basename',
               'executing_runner_sha256':verification.get('executing_runner_sha256'),
               'packaged_runner_sha256':verification.get('acceptance_runner_sha256'),
               'test_suite_sha256':verification.get('test_suite_sha256'),
               'runtime_plan_sha256':verification.get('runtime_plan_sha256'),
               'holdout_fixture_matches_selection':verification.get('holdout_fixture_matches_selection')},
 'source_commit':plan['upstream_commit'],'source_tree_sha1':plan['upstream_tree_sha1'],
 'frozen_bundle_sha256':sha(bundle),
 'holdout_selection':read_json(out/'package-verification.json').get('holdout_selection'),
 'source_archive_sha256':sha(pkg/'inputs/ctranslate2-source.tar.gz'),
 'device':'MetaX C550 sGPU 1 (50% allocation)', 'visible_memory_bytes':framework.get('visible_memory_bytes'),
 'maca_version':sdk,'framework':framework,'visible_device_list':device,
 'stock_gpu':{'configure_exit':stock_configure_rc,'build_exit':stock_build_rc,
              'bridge_reported_build_exit':stock_bridge_build_rc,
              'recognized_compatibility_failure':'invalid output constraint' in stock_log.lower(),
              'log_sha256':{name:sha(out/name) for name in ['stock-configure.log','stock-build.log']}},
 'patch':{'check_exit':patch_check_rc,'apply_exit':patch_apply_rc,'patch_sha256':sha(pkg/'inputs/ctranslate2-port.patch'),
          'applied_delta_sha256':sha(out/'applied-delta.patch')},
 'build':{'candidate_configure_exit':candidate_configure_rc,'candidate_build_exit':candidate_build_rc,
          'bridge_reported_candidate_build_exit':candidate_bridge_build_rc,
          'candidate_library_sha256':sha(work/'candidate-gpu/libctranslate2.so'),
          'candidate_fixture_sha256':sha(work/'gpu-fixture'),'cpu_configure_exit':cpu_configure_rc,
          'cpu_build_exit':cpu_build_rc,'cpu_test_exit':cpu_tests_rc,
          'cpu_test_filter':'OpTest.Transpose1D:OpTest.Squeeze:OpTest.Unsqueeze:OpTest.GemmInt16:OpTest.QuantizeINT16:TranslatorTest/ModelVariantTest.Transliteration/v2_aren_transliteration:TranslatorTest/SearchVariantTest.TranslateBatch/GreedySearch',
          'cpu_test_log_sha256':sha(out/'cpu-tests.log')},
 'reference':{'cpu_exit':int((out/'reference-cpu.rc').read_text()) if (out/'reference-cpu.rc').exists() else None,
             'gpu_exit':reference_gpu_rc,'exact_cpu_gpu_match':same('reference'),
             'cases':len(read_json(pkg/'plan.json').get('previous_inputs',[]))},
 'holdout':{'fixture_sha256':sha(pkg/'fixtures/holdout.tsv'),'cpu_exit':int((out/'holdout-cpu.rc').read_text()) if (out/'holdout-cpu.rc').exists() else None,
            'gpu_exit':holdout_gpu_rc,'exact_cpu_gpu_match':same('holdout'),
            'case_count':len(holdout_rows),'distinct_outputs':len({tuple(x) for x in holdout_rows})},
 'upstream_golden':{'cpu_exit':gold_cpu_rc,'gpu_exit':gold_gpu_rc,
                    'expected_output_match':(out/'gold-gpu.tsv').read_bytes()==(pkg/'fixtures/gold-expected.tsv').read_bytes(),
                    'exact_cpu_gpu_match':same('gold'),
                    'expected_output_sha256':sha(pkg/'fixtures/gold-expected.tsv')},
 'batch':{'cpu_exit':batch_cpu_rc,'gpu_exit':batch_gpu_rc,
          'expected_output_match':(out/'batch-gpu.tsv').read_bytes()==(pkg/'fixtures/batch-expected.tsv').read_bytes(),
          'exact_cpu_gpu_match':same('batch'),
          'expected_output_sha256':sha(pkg/'fixtures/batch-expected.tsv')},
 'gpu_process_observed':bool(re.search(rf'(?<!\d){gpu_pid}(?!\d)',proc)
                              and 'libctranslate2' in proc and '/dev/mxcd' in proc),
 'negative_control':{'exit':negative_rc,'model_bin_open_error':'model.bin' in negative and ('open' in negative.lower() or 'load' in negative.lower()),
                     'log_sha256':sha(out/'negative.log')},
 'observed_inference_tokens':{
    'coverage':'gpu_runs_only',
    'runs':{suite:{'input_tokens':sum(len(line.split('\t')) for line in (pkg/'fixtures'/f'{suite}.tsv').read_text('utf-8').splitlines()),
                   'output_tokens':sum(max(0,len(line.split('\t'))-1) for line in (out/f'{suite}-gpu.tsv').read_text('utf-8').splitlines()) if (out/f'{suite}-gpu.tsv').exists() else None}
            for suite in ['reference','holdout']},
 },
 'fixture_linkage':{
    'cpu_fixture_ldd':(out/'cpu-fixture-ldd.txt').read_text(errors='replace') if (out/'cpu-fixture-ldd.txt').exists() else '',
    'gpu_fixture_ldd':(out/'gpu-fixture-ldd.txt').read_text(errors='replace') if (out/'gpu-fixture-ldd.txt').exists() else '',
    'cpu_uses_stock_cpu_library':str(work/'cpu'/'libctranslate2.so') in (out/'cpu-fixture-ldd.txt').read_text(errors='replace') if (out/'cpu-fixture-ldd.txt').exists() else False,
    'gpu_uses_patched_gpu_library':str(work/'candidate-gpu'/'libctranslate2.so') in (out/'gpu-fixture-ldd.txt').read_text(errors='replace') if (out/'gpu-fixture-ldd.txt').exists() else False,
  },
 'evidence_hashes':{name:sha(out/name) for name in ['device.txt','framework.json','maca-version.txt','gpu-process.txt','reference-cpu.tsv','reference-gpu.tsv','holdout-cpu.tsv','holdout-gpu.tsv','gold-cpu.tsv','gold-gpu.tsv','batch-cpu.tsv','batch-gpu.tsv','cpu-fixture-ldd.txt','gpu-fixture-ldd.txt','library-sections.txt','library-dynamic.txt','binary-sha256.txt']},
}
report['checks']={
 'package_verified':verify_rc==0,
 'c550_device_visible':'MXC550' in device and device_rc==0,
 'expected_framework':'metax3.10.2.6' in framework.get('torch','').lower() and framework_rc==0,
 'sdk_version_pinned':sdk=='Version:3.10.2.6',
 'holdout_generation_reproducible':report['holdout_selection'].get('matches_frozen_holdout') is True,
 'runtime_plan_bound':verify_rc==0 and verification.get('runtime_plan_sha256')==test_suite.get('runtime_plan',{}).get('sha256'),
 'executing_runner_bound':verify_rc==0 and verification.get('executing_runner_sha256')==verification.get('acceptance_runner_sha256'),
 'holdout_fixture_matches_selection':verification.get('holdout_fixture_matches_selection') is True,
 'run_labels_bound':verification.get('suite_run_label')==verification.get('plan_run_label'),
 'stock_gpu_gap_captured':stock_configure_rc==0 and report['stock_gpu']['recognized_compatibility_failure']
                          and 'built target ctranslate2' not in stock_log.lower(),
 'complete_port_patch_applied':patch_check_rc==0 and patch_apply_rc==0,
 'candidate_gpu_build':candidate_configure_rc==0 and candidate_build_rc==0
                       and 'built target ctranslate2' in (out/'candidate-build.log').read_text(errors='replace').lower()
                       and bool(report['build']['candidate_library_sha256']),
 'candidate_contains_maca_fatbin':'.mc_fatbin' in sections,
 'cpu_regression_tests':cpu_build_rc==0 and cpu_tests_rc==0,
 'original_cpu_gpu_parity':report['reference']['cpu_exit']==0 and reference_gpu_rc==0 and report['reference']['exact_cpu_gpu_match'],
 'independent_holdout_cpu_gpu_parity':report['holdout']['cpu_exit']==0 and holdout_gpu_rc==0 and report['holdout']['exact_cpu_gpu_match'] and report['holdout']['case_count']==8 and report['holdout']['distinct_outputs']==8,
 'upstream_known_translation':gold_cpu_rc==0 and gold_gpu_rc==0 and report['upstream_golden']['expected_output_match'] and report['upstream_golden']['exact_cpu_gpu_match'],
 'upstream_batch_translation':batch_cpu_rc==0 and batch_gpu_rc==0 and report['batch']['expected_output_match'] and report['batch']['exact_cpu_gpu_match'],
 'correct_library_pairing':report['fixture_linkage']['cpu_uses_stock_cpu_library'] and report['fixture_linkage']['gpu_uses_patched_gpu_library'],
 'gpu_process_observed':report['gpu_process_observed'],
 'missing_model_control':negative_rc==5 and report['negative_control']['model_bin_open_error'],
}
report['passed']=all(report['checks'].values())
(out/'result.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n',encoding='utf-8')
print(json.dumps({'passed':report['passed'],'checks':report['checks'],'score':None},ensure_ascii=False))
raise SystemExit(0 if report['passed'] else 1)
PY
summary_rc=$?
printf '%s\n' "$summary_rc" >"$result/summary.exit"
exit "$summary_rc"
