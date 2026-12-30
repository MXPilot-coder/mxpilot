import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const directory = path.resolve('.data/migration-trial');
const upstream = await fs.readFile(path.join(directory, 'vectorAdd.upstream.cu'));
const blob = createHash('sha1').update(`blob ${upstream.length}\0`).update(upstream).digest('hex');
if (blob !== 'b5392c3393955ccaf46beb3c95a11d475de838b8') throw new Error('Upstream blob does not match the verified repository tree');
let candidate = upstream.toString('utf8')
  .replace('#include <cuda_runtime_api.h>', '#include <mc_runtime.h>\n#include <mc_common.h>')
  .replace('#include <cuda/cmath>', '#include <cmath>\nstatic int maca_ceil_div(int n, int d) { return (n + d - 1) / d; }')
  .replace('cuda::ceil_div', 'maca_ceil_div')
  .replace(/\bcuda(MallocManaged|DeviceSynchronize|Free)\b/g, 'mc$1')
  .replace('std::srand(std::time({}));', 'static unsigned seed = 20261117; std::srand(seed++);');
if (/\bcuda(?:MallocManaged|DeviceSynchronize|Free|::ceil_div)\b/.test(candidate)) throw new Error('Untranslated runtime operation');
const evaluator = `// MXPilot frozen CPU-reference evaluator; not a performance benchmark.
#define main upstream_sample_main
#include "vectorAdd.maca.cpp"
#undef main
#include <vector>
#include <cmath>
#include <cstdio>
#include <cstdlib>

static void checked(mcError_t code, const char* operation) {
  if (code != mcSuccess) { std::fprintf(stderr, "%s failed: %s\\n", operation, mcGetErrorString(code)); std::exit(2); }
}
int main() {
  int count = 0;
  checked(mcGetDeviceCount(&count), "device_count");
  if (count < 1) return 3;
  checked(mcSetDevice(0), "select_device");
  const int sizes[] = {1, 255, 256, 257, 1024, 65537};
  int verified = 0;
  double max_error = 0;
  for (int n : sizes) {
    std::vector<float> a(n), b(n), result(n);
    for (int i=0; i<n; ++i) { a[i] = float(i%97-48)/16.0f; b[i] = float(i%31-15)/32.0f; }
    float *da=nullptr, *db=nullptr, *dc=nullptr;
    checked(mcMalloc((void**)&da, n*sizeof(float)), "allocate_a");
    checked(mcMalloc((void**)&db, n*sizeof(float)), "allocate_b");
    checked(mcMalloc((void**)&dc, n*sizeof(float)), "allocate_c");
    checked(mcMemcpy(da,a.data(),n*sizeof(float),mcMemcpyHostToDevice), "upload_a");
    checked(mcMemcpy(db,b.data(),n*sizeof(float),mcMemcpyHostToDevice), "upload_b");
    vecAdd<<<(n+255)/256,256>>>(da,db,dc,n);
    checked(mcGetLastError(), "launch");
    checked(mcDeviceSynchronize(), "synchronize");
    checked(mcMemcpy(result.data(),dc,n*sizeof(float),mcMemcpyDeviceToHost), "download");
    for (int i=0; i<n; ++i) {
      const double expected = double(a[i])+double(b[i]);
      const double error = std::fabs(double(result[i])-expected);
      if (!std::isfinite(result[i]) || error > 1e-6) { std::fprintf(stderr,"mismatch n=%d i=%d\\n",n,i); return 4; }
      if (error > max_error) max_error = error;
      ++verified;
    }
    checked(mcFree(da),"free_a"); checked(mcFree(db),"free_b"); checked(mcFree(dc),"free_c");
  }
  std::printf("MXPILOT_EVALUATOR {\\"cases_passed\\":6,\\"cases_total\\":6,\\"elements_checked\\":%d,\\"max_abs_error\\":%.12g,\\"device_count\\":%d}\\n",verified,max_error,count);
  return 0;
}
`;
const files = { 'vectorAdd.upstream.cu': upstream, 'vectorAdd.maca.cpp': Buffer.from(candidate), 'evaluator.cpp': Buffer.from(evaluator) };
for (const [name, bytes] of Object.entries(files)) await fs.writeFile(path.join(directory, name), bytes);
const payload = Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, bytes.toString('base64')]));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const manifest = {
  schema_version: 1, source_repository: 'https://github.com/NVIDIA/cuda-samples',
  source_commit: '0ec046d5e99d7214cc8e9fbac2cc1e66f3019878', source_path: 'cpp/0_Introduction/vectorAdd/vectorAdd.cu', source_git_blob: blob,
  remote_directory: '/data/mxpilot/trials/vectoradd-20261117-hb1',
  kind: 'authorized_bounded_manual_migration_trial', automated_agent: false, container_digest: null,
  files: Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, { sha256: sha(bytes), size_bytes: bytes.length }])),
  limits: { compile_timeout_seconds: 90, run_timeout_seconds: 30, cases: [1,255,256,257,1024,65537], max_abs_error: 1e-6 },
  performance: 'not_measured', cuda_baseline: 'not_available', publication: 'not_requested'
};
await fs.writeFile(path.join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2));
const runner = `import base64,datetime,hashlib,json,os,pathlib,signal,subprocess,time
manifest=json.loads(${JSON.stringify(JSON.stringify(manifest))})
payload=json.loads(${JSON.stringify(JSON.stringify(payload))})
root=pathlib.Path(manifest['remote_directory'])
root.mkdir(parents=True,exist_ok=False)
for name,encoded in payload.items():
 data=base64.b64decode(encoded)
 assert hashlib.sha256(data).hexdigest()==manifest['files'][name]['sha256']
 (root/name).write_bytes(data)
(root/'manifest.json').write_text(json.dumps(manifest,indent=2))
env=os.environ.copy()
env['MACA_PATH']='/opt/maca'
env['LD_LIBRARY_PATH']='/opt/maca/lib:/opt/maca/lib64:'+env.get('LD_LIBRARY_PATH','')
result={'schema_version':1,'status':'running','started_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'remote_directory':str(root),'source_commit':manifest['source_commit'],'container_digest':None,'automated_agent':False,'steps':[],'performance':'not_measured','cuda_baseline':'not_available'}
def persist(): (root/'result.json').write_text(json.dumps(result,indent=2))
def run_step(name,args,seconds):
 started=time.monotonic()
 p=subprocess.Popen(args,cwd=root,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,start_new_session=True)
 timed_out=False
 try: out,err=p.communicate(timeout=seconds)
 except subprocess.TimeoutExpired:
  timed_out=True
  os.killpg(p.pid,signal.SIGKILL)
  out,err=p.communicate()
 (root/(name+'.stdout.log')).write_text(out)
 (root/(name+'.stderr.log')).write_text(err)
 step={'name':name,'argv':args,'exit_code':p.returncode,'timed_out':timed_out,'elapsed_seconds':round(time.monotonic()-started,3),'stdout':out[:10000],'stderr':err[:10000]}
 result['steps'].append(step);persist()
 return step
persist()
compiler='/opt/maca/mxgpu_llvm/bin/mxcc'
flags=['-x','maca','-offload-arch','native','--maca-path=/opt/maca']
try:
 compile_sample=run_step('compile_sample',[compiler,*flags,'vectorAdd.maca.cpp','-o','vectorAdd'],90)
 if compile_sample['exit_code']==0:
  sample=run_step('run_sample',[str(root/'vectorAdd'),'1024'],30)
 compile_eval=run_step('compile_evaluator',[compiler,*flags,'evaluator.cpp','-o','evaluator'],90)
 if compile_eval['exit_code']==0:
  evaluation=run_step('run_evaluator',[str(root/'evaluator')],30)
  for line in evaluation['stdout'].splitlines():
   if line.startswith('MXPILOT_EVALUATOR '): result['correctness']=json.loads(line[len('MXPILOT_EVALUATOR '):])
 ok=len(result['steps'])==4 and all(x['exit_code']==0 and not x['timed_out'] for x in result['steps']) and result.get('correctness',{}).get('cases_passed')==6 and 'CPU and GPU answers match' in result['steps'][1]['stdout']
 result['status']='passed' if ok else 'failed'
except Exception as error:
 result.update(status='error',error_type=type(error).__name__)
result['finished_at']=datetime.datetime.now(datetime.timezone.utc).isoformat()
result['artifacts']={p.name:{'size_bytes':p.stat().st_size,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in root.iterdir() if p.is_file() and p.name!='result.json'}
persist()
print(json.dumps(result))
`;
await fs.writeFile(path.join(directory, 'run-remote-trial.py'), runner);
console.log(`Prepared source ${blob}; frozen evaluator and candidate; remote trial ${manifest.remote_directory}`);
