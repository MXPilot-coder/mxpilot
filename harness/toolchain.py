"""Auditable CLI provisioning and private per-task configuration; no global rewrites."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import tarfile
from urllib.request import Request,urlopen

from .store import now

DEFAULT_VERSIONS={'codex':'0.167.2','claude':'2.1.322'}


def codex_config(home):
    source=Path(home)/'config.toml'
    if not source.exists():return {}
    try:
        try:import tomllib as toml
        except ImportError:import tomli as toml
    except ImportError:raise ValueError('MISSING_API: install requirements-agent.txt on Python <3.11')
    return toml.loads(source.read_text())


def private_write(path, content):
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
    with os.fdopen(fd,'w') as f:f.write(content)
    path.chmod(0o600)


def read_json(path):
    try:return json.loads(Path(path).read_text())
    except (OSError,ValueError):return {}


class Toolchain:
    def __init__(self,runtime):
        self.directory=Path(runtime).resolve()/'toolchain';self.directory.mkdir(parents=True,exist_ok=True,mode=0o700)

    def executable(self,provider):
        if provider not in ['codex','claude']:raise ValueError('Unknown agent provider')
        local=self.directory/'bin'/provider
        return str(local) if local.is_file() else shutil.which(provider)

    def inspect(self):
        results={}
        for provider in ['codex','claude']:
            binary=self.executable(provider);version=None;error=None
            if binary:
                try:
                    p=subprocess.run([binary,'--version'],capture_output=True,text=True,timeout=15)
                    version=p.stdout.strip()[:120];error=None if p.returncode==0 else 'CLI version probe failed'
                except Exception as exc:error=type(exc).__name__
            results[provider]={'installed':bool(binary),'version':version,'path':binary,'error':error,
                              'model':'gpt-6.1','auth':self.auth_status(provider),'connectivity':'requires_real_probe'}
        return results

    def auth_status(self,provider):
        if provider=='codex':
            home=Path(os.environ.get('CODEX_HOME',str(Path.home()/'.codex')))
            data=codex_config(home);custom=data.get('model_providers',{}).get(data.get('model_provider'),{})
            return 'configured' if (home/'auth.json').exists() or os.environ.get('OPENAI_API_KEY') or os.environ.get(custom.get('env_key','')) or custom.get('experimental_bearer_token') else 'missing'
        settings=read_json(Path.home()/'.claude/settings.json').get('env',{})
        return 'configured' if any(os.environ.get(k) or settings.get(k) for k in ['ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN']) else 'missing_api_auth'

    def prepare(self,provider,folder):
        """Return process env; files containing auth live outside downloadable artifacts."""
        private=self.session_directory(provider,folder);private.mkdir(parents=True,exist_ok=True,mode=0o700)
        env={k:v for k,v in os.environ.items() if k in ['PATH','HOME','USER','LANG','LC_ALL','TMPDIR','LD_LIBRARY_PATH','SSL_CERT_FILE','SSL_CERT_DIR','HTTP_PROXY','HTTPS_PROXY','NO_PROXY']}
        if provider=='codex':
            home=Path(os.environ.get('CODEX_HOME',str(Path.home()/'.codex')))
            if (home/'auth.json').exists():private_write(private/'auth.json',(home/'auth.json').read_text())
            if os.environ.get('OPENAI_API_KEY'):env['OPENAI_API_KEY']=os.environ['OPENAI_API_KEY']
            config='model = "gpt-6.1"\napproval_policy = "never"\nsandbox_mode = "read-only"\n'
            data=codex_config(home);provider_name=data.get('model_provider')
            if provider_name and provider_name in data.get('model_providers',{}):
                config+='model_provider = '+json.dumps(provider_name)+'\n'
                config+='[model_providers.'+json.dumps(provider_name)+']\n'
                allowed=['name','base_url','wire_api','env_key','requires_openai_auth','experimental_bearer_token']
                for key,value in data['model_providers'][provider_name].items():
                    if key not in allowed:continue
                    if isinstance(value,(str,bool,int)):config+=key+' = '+json.dumps(value)+'\n'
                    if key=='env_key' and value in os.environ:env[value]=os.environ[value]
            private_write(private/'config.toml',config);env['CODEX_HOME']=str(private)
        else:
            source=read_json(Path.home()/'.claude/settings.json').get('env',{})
            for key in ['ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','ANTHROPIC_BASE_URL']:
                value=os.environ.get(key) or source.get(key)
                if value:env[key]=str(value)
            env.update(CLAUDE_CONFIG_DIR=str(private),CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC='1',CLAUDE_CODE_SIMPLE='1')
            private_write(private/'settings.json','{}')
        return env

    def session_directory(self,provider,folder):
        identity=hashlib.sha256((provider+':'+str(Path(folder).resolve())).encode()).hexdigest()[:24]
        return self.directory/'sessions'/identity

    @staticmethod
    def fetch(url,limit=350_000_000):
        with urlopen(Request(url,headers={'User-Agent':'MXPilot-toolchain/0.3'}),timeout=45) as response:
            data=response.read(limit+1)
        if len(data)>limit:raise ValueError('Installer byte limit exceeded')
        return data

    def install(self,provider,version=None):
        """Install missing Linux CLIs in project runtime; never upgrade an existing binary."""
        if self.executable(provider):return {'status':'already_installed',**self.inspect()[provider]}
        version=version or DEFAULT_VERSIONS[provider]
        if platform.system()!='Linux' or platform.machine() not in ['x86_64','aarch64']:
            raise ValueError('Automatic installer currently supports Linux x86_64/aarch64')
        if version is not None and not re.fullmatch(r'\d+\.\d+\.\d+',version):raise ValueError('Version must be x.y.z')
        arch='x64' if platform.machine()=='x86_64' else 'arm64'
        # Official scoped npm distributions include native platform packages; no Node runtime needed.
        package='@openai/codex' if provider=='codex' else '@anthropic-ai/claude-code'
        metadata=json.loads(self.fetch('https://registry.npmjs.org/'+package+'/'+version,2_000_000))
        resolved=metadata['version']
        dependencies=metadata.get('optionalDependencies',{})
        name=package+'-linux-'+arch
        if name not in dependencies:raise ValueError('Official native package unavailable; install CLI manually or configure a supported version')
        dependency=dependencies[name]
        if dependency.startswith('npm:'):
            target,revision=dependency[4:].rsplit('@',1)
        else:target,revision=name,dependency
        native=json.loads(self.fetch('https://registry.npmjs.org/'+target+'/'+revision,2_000_000))
        dist=native['dist'];url=dist['tarball']
        if not url.startswith('https://registry.npmjs.org/'):raise ValueError('Unexpected installer host')
        archive=self.fetch(url)
        expected=dist['integrity'];actual='sha512-'+base64.b64encode(hashlib.sha512(archive).digest()).decode()
        if actual!=expected:raise ValueError('INSTALLER_HASH_MISMATCH')
        with tarfile.open(fileobj=io.BytesIO(archive),mode='r:gz') as tar:
            matches=[m for m in tar.getmembers() if m.isfile() and Path(m.name).name==provider and m.size<350_000_000]
            if len(matches)!=1:raise ValueError('Native executable could not be uniquely identified')
            data=tar.extractfile(matches[0]).read()
        binary=self.directory/'bin'/provider;binary.parent.mkdir(exist_ok=True)
        temporary=binary.with_suffix('.new');temporary.write_bytes(data);temporary.chmod(0o700)
        check=subprocess.run([str(temporary),'--version'],capture_output=True,text=True,timeout=20)
        if check.returncode:raise ValueError('Installed executable failed version probe')
        temporary.replace(binary)
        receipt={'provider':provider,'version':resolved,'installed_at':now(),'source':url,'integrity':expected,
                 'binary_sha256':hashlib.sha256(data).hexdigest(),'status':'installed','native_version':check.stdout.strip()}
        (self.directory/(provider+'-install.json')).write_text(json.dumps(receipt,indent=2));return receipt
