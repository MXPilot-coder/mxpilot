"""Versioned, hash-checked local model assets. Ingestion never executes model code."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import threading
import time
from urllib.parse import quote
from urllib.request import Request, urlopen

try:
    from .store import Store, now
except ImportError:
    from store import Store, now

PRESETS = {'qwen25-05b': {'model_id':'Qwen/Qwen2.5-0.5B-Instruct',
    'revision':'7ae557604adf67be50417f59c2c2f167def9a775', 'license':'apache-2.0',
    'dtype':'float16','quantization':'none','estimated_weight_gib':.93,
    'note':'Small real-model functional baseline; not a production capacity benchmark.'}}
ENDPOINTS = {'official':'https://huggingface.co','mirror':'https://hf-mirror.com'}
ALLOWED = {'config.json','generation_config.json','tokenizer.json','tokenizer_config.json',
           'special_tokens_map.json','vocab.json','merges.txt','LICENSE','README.md','model.safetensors.index.json'}


def digest_file(path, git_blob=False):
    h = hashlib.sha1() if git_blob else hashlib.sha256()
    if git_blob:
        h.update(f'blob {path.stat().st_size}\0'.encode())
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(4*1024*1024), b''):
            h.update(chunk)
    return h.hexdigest()


def inspect_directory(directory):
    directory=Path(directory).resolve()
    if not directory.is_dir() or not (directory/'config.json').is_file():
        raise ValueError('ASSET_INVALID: missing local config.json')
    config=json.loads((directory/'config.json').read_text())
    files=[]
    for path in sorted(directory.iterdir()):
        if path.name not in ALLOWED and not path.name.endswith('.safetensors'):
            continue
        if not path.is_file() or path.is_symlink():
            raise ValueError('ASSET_INVALID: symlinks/non-files are not model assets')
        files.append({'path':path.name,'bytes':path.stat().st_size,'sha256':digest_file(path)})
    weights=[f for f in files if f['path'].endswith('.safetensors')]
    if not weights or not any(f['path']=='tokenizer.json' for f in files):
        raise ValueError('ASSET_INVALID: safetensors weights and tokenizer.json are required')
    index=directory/'model.safetensors.index.json'
    if index.exists():
        needed=set(json.loads(index.read_text())['weight_map'].values())
        if not needed.issubset({f['path'] for f in weights}):
            raise ValueError('ASSET_INVALID: missing model weight shards')
    if sum(f['bytes'] for f in files)>32*2**30:
        raise ValueError('ASSET_INVALID: model exceeds 32 GiB local registry budget')
    identity=hashlib.sha256(json.dumps(files,sort_keys=True).encode()).hexdigest()
    return {'local_path':str(directory),'files':files,'manifest_sha256':identity,
            'weight_bytes':sum(f['bytes'] for f in weights),'architecture':config.get('architectures'),
            'model_type':config.get('model_type'),'vocab_size':config.get('vocab_size'),
            'trust_remote_code':False,'format':'safetensors','verified_at':now()}


def verify_asset(asset):
    actual=inspect_directory(asset['local_path'])
    if actual['manifest_sha256']!=asset['manifest_sha256']:
        raise ValueError('ASSET_HASH_MISMATCH: local model files differ from frozen manifest')
    return actual


class Assets:
    def __init__(self, runtime, store):
        self.runtime,self.store=Path(runtime).resolve(),store
        self.directory=self.runtime/'models';self.directory.mkdir(parents=True,exist_ok=True)
        self.lock=threading.RLock();self.active=set()
        for a in self.store.all('asset'):
            if a.get('status') in ['downloading','verifying']:
                self.store.update('asset',a['id'],status='interrupted',error='Controller restarted',finished_at=now())

    def state(self):
        return {'assets':self.store.all('asset'),'presets':PRESETS,'endpoints':ENDPOINTS}

    def register(self, data):
        model_id=str(data.get('model_id','')).strip();revision=str(data.get('revision','')).strip()
        if not re.fullmatch(r'[\w.-]+/[\w.-]+',model_id) or not re.fullmatch(r'[A-Za-z0-9._-]{1,80}',revision):
            raise ValueError('model_id should be owner/name; revision must be an explicit local/upstream version')
        path=Path(str(data.get('local_path',''))).resolve()
        if not path.is_dir():raise ValueError('Local model directory does not exist')
        if data.get('dtype','float16')!='float16' or data.get('quantization','none')!='none':
            raise ValueError('Current real-model evaluator requires float16 / quantization=none')
        asset={'id':self.store.id('asset'),'created_at':now(),'status':'verifying','model_id':model_id,
               'revision':revision,'tokenizer_revision':str(data.get('tokenizer_revision') or revision),
               'local_path':str(path),'license':str(data.get('license') or 'unknown')[:200],
               'dtype':'float16','quantization':'none','provenance':'user-declared local source; hashes measured by controller'}
        self.store.put('asset',asset)
        def work():
            try:self.store.update('asset',asset['id'],**inspect_directory(path),status='ready',finished_at=now())
            except Exception as exc:self.store.update('asset',asset['id'],status='failed',error=str(exc)[:600],finished_at=now())
        threading.Thread(target=work,daemon=True).start();return asset

    def download(self, preset='qwen25-05b', endpoint='mirror'):
        if preset not in PRESETS or endpoint not in ENDPOINTS:
            raise ValueError('Unsupported model preset/source')
        key=preset  # Both endpoints write the same pinned directory; serialize them.
        with self.lock:
            if key in self.active:raise ValueError('This model download is already active')
            self.active.add(key)
        spec=PRESETS[preset]
        asset={'id':self.store.id('asset'),'created_at':now(),'status':'downloading',**spec,
               'tokenizer_revision':spec['revision'],'endpoint':ENDPOINTS[endpoint],
               'source_kind':endpoint,'downloaded_bytes':0,'total_bytes':None,
               'provenance':'Public '+endpoint+'; pinned revision; LFS SHA256 / Git blob checks plus local SHA256'}
        self.store.put('asset',asset)
        threading.Thread(target=self._download,args=(asset,key),daemon=True).start();return asset

    def _download(self, asset, key):
        try:
            deadline=time.monotonic()+900
            endpoint=asset['endpoint'];name=asset['model_id'];revision=asset['revision']
            url=f'{endpoint}/api/models/{name}/revision/{revision}?blobs=true'
            with urlopen(Request(url,headers={'User-Agent':'MXPilot-model-assets/0.2'}),timeout=30) as response:
                metadata=json.loads(response.read(2_000_000))
            if metadata.get('sha')!=revision:raise ValueError('ASSET_HASH_MISMATCH: source revision differs')
            selected=[f for f in metadata['siblings'] if f['rfilename'] in ALLOWED or re.fullmatch(r'model(?:-\d+-of-\d+)?\.safetensors',f['rfilename'])]
            total=sum(f.get('size',0) for f in selected)
            if total>2*2**30 or not total:raise ValueError('Download exceeds 2 GiB preset budget or source has no sizes')
            folder=self.directory/(name.replace('/','--')+'--'+revision[:12]);folder.mkdir(exist_ok=True)
            self.store.update('asset',asset['id'],local_path=str(folder),total_bytes=total)
            done=0;checks=[]
            for f in selected:
                filename=f['rfilename'];target=folder/filename
                expected=(f.get('lfs') or {}).get('sha256') or f.get('blobId')
                if not expected:raise ValueError('ASSET_INVALID: source provides no hash for '+filename)
                git_blob=not bool(f.get('lfs'))
                if not (target.exists() and target.stat().st_size==f['size'] and digest_file(target,git_blob)==expected):
                    part=target.with_name(target.name+'.partial')
                    # Bounded streaming with three attempts; incomplete files never become ready assets.
                    error=None
                    for attempt in range(3):
                        try:
                            request=Request(f'{endpoint}/{name}/resolve/{revision}/{quote(filename)}',headers={'User-Agent':'MXPilot-model-assets/0.2'})
                            last=time.monotonic();read=0
                            with urlopen(request,timeout=45) as response,part.open('wb') as output:
                                while True:
                                    if time.monotonic()>deadline:
                                        raise TimeoutError('Model download exceeded 15 minute budget')
                                    chunk=response.read(2*1024*1024)
                                    if not chunk:break
                                    read+=len(chunk)
                                    if read>f['size']:raise ValueError('ASSET_INVALID: response exceeds declared size')
                                    output.write(chunk)
                                    if time.monotonic()-last>1:
                                        self.store.update('asset',asset['id'],current_file=filename,downloaded_bytes=done+read)
                                        last=time.monotonic()
                            if part.stat().st_size!=f['size'] or digest_file(part,git_blob)!=expected:
                                raise ValueError('ASSET_HASH_MISMATCH: '+filename)
                            part.replace(target);error=None;break
                        except Exception as exc:error=exc
                    if error:raise error
                done+=f['size'];checks.append({'path':filename,'expected':expected,'algorithm':'git-blob-sha1' if git_blob else 'sha256','matched':True})
                self.store.update('asset',asset['id'],downloaded_bytes=done,current_file=filename)
            (folder/'mxpilot-source.json').write_text(json.dumps({'metadata_url':url,'revision':revision,'source_checks':checks},indent=2))
            self.store.update('asset',asset['id'],**inspect_directory(folder),status='ready',source_checks=checks,
                              license=metadata.get('cardData',{}).get('license') or asset['license'],finished_at=now())
        except Exception as exc:
            self.store.update('asset',asset['id'],status='failed',error=type(exc).__name__+': '+str(exc)[:500],finished_at=now())
        finally:
            with self.lock:self.active.discard(key)


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--runtime',default='runtime');parser.add_argument('--endpoint',default='mirror',choices=list(ENDPOINTS));args=parser.parse_args()
    runtime=Path(args.runtime).resolve();runtime.mkdir(exist_ok=True);manager=Assets(runtime,Store(runtime/'mxpilot.sqlite3'))
    asset=manager.download(endpoint=args.endpoint)
    while True:
        current=manager.store.get('asset',asset['id']);print(json.dumps({k:current.get(k) for k in ['id','status','current_file','downloaded_bytes','total_bytes','error']},ensure_ascii=False),flush=True)
        if current['status'] not in ['downloading','verifying']:break
        time.sleep(10)
    raise SystemExit(0 if current['status']=='ready' else 1)
