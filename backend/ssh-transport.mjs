import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const script = fileURLToPath(new URL('./ssh-password-tunnel.py', import.meta.url));
const workdir = path.dirname(script);
const interpreterFlags = ['-E', '-P', '-B'];
const probe = 'import paramiko, sys; assert sys.version_info >= (3, 11); print("MXPILOT_SSH_READY")';

export async function findSshPasswordClient() {
  const candidates = process.platform === 'win32'
    ? [{ command: path.join(process.env.SystemRoot || 'C:\\Windows', 'py.exe'), args: ['-3'] }, { command: 'python.exe', args: [] }]
    : [{ command: 'python3', args: [] }];

  for (const client of candidates) {
    try {
      const { stdout } = await execFileAsync(client.command, [...client.args, ...interpreterFlags, '-c', probe], {
        cwd: workdir, timeout: 3000, windowsHide: true, maxBuffer: 4096
      });
      if (stdout.trim() === 'MXPILOT_SSH_READY') return client;
    } catch { /* Try the next installed interpreter. */ }
  }
  return null;
}

export function spawnSshPasswordTunnel(client, { host, port, username, hostKey, password, localPort = 0, targetPort }) {
  const child = spawn(client.command, [...client.args, ...interpreterFlags, script], {
    cwd: workdir, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
  });
  // Keep the pipe open for fixed observation requests and parent exit detection.
  const input = Buffer.from(JSON.stringify({ host, port, username, hostKey, password, localPort, targetPort }) + '\n');
  child.stdin.on('error', () => {});
  child.stdin.write(input, () => input.fill(0));
  child.once('exit', () => child.stdin.destroy());
  child.observeNode = () => observeSshNode(child);
  child.setupToolchain = config => setupSshToolchain(child, config);
  const lines = createInterface({input:child.stdout,crlfDelay:Infinity});
  child.batchRequest = input => requestSshBatch(child, lines, input);
  return child;
}

function requestSshBatch(child, lines, input) {
  const body = JSON.stringify(input);
  if (!child.stdin?.writable || child.exitCode !== null || child.killed || Buffer.byteLength(body)>32000) {
    return Promise.reject(observationError('SSH_BATCH_REQUEST_UNAVAILABLE'));
  }
  return new Promise((resolve,reject)=>{
    const id=randomBytes(16).toString('hex');
    const prefix='SSH_BATCH_RESULT '+id+' ';
    const finish=(error,value)=>{
      clearTimeout(timer);
      lines.off('line',onLine);
      child.off('close',onClose);
      child.off('error',onClose);
      if(error)reject(error);else resolve(value);
    };
    const onClose=()=>finish(observationError('SSH_TRANSPORT_CLOSED'));
    const onLine=line=>{
      if(!line.startsWith(prefix))return;
      try{
        if(Buffer.byteLength(line)>1_015_000)throw new Error();
        const value=JSON.parse(line.slice(prefix.length));
        if(!value||value.error)throw new Error();
        finish(null,value);
      }catch{finish(observationError('SSH_BATCH_RESPONSE_INVALID'));}
    };
    const timer=setTimeout(()=>finish(observationError('SSH_BATCH_RPC_TIMEOUT')),24000);
    lines.on('line',onLine);
    child.once('close',onClose);
    child.once('error',onClose);
    child.stdin.write('SSH_BATCH '+id+' '+body+'\n',error=>{if(error)onClose();});
  });
}

function setupSshToolchain(child, config) {
  return new Promise((resolve, reject) => {
    if (!child.stdin?.writable || child.exitCode !== null || child.killed) {
      reject(observationError('SSH_TRANSPORT_CLOSED'));
      return;
    }
    const id = randomBytes(16).toString('hex');
    const prefix = `SSH_TOOLCHAIN ${id} `;
    let partial = '';
    const finish = (error, value) => {
      clearTimeout(timer);
      child.stdout.off('data', onData);
      child.off('close', onClose);
      child.off('error', onClose);
      if (error) reject(error); else resolve(value);
    };
    const onClose = () => finish(observationError('SSH_TRANSPORT_CLOSED'));
    const onData = chunk => {
      const lines = (partial + chunk.toString('utf8')).split('\n');
      partial = lines.pop();
      const line = lines.find(value => value.startsWith(prefix));
      if (!line && !(partial.startsWith(prefix) && partial.length >= 8192)) return;
      try {
        if (!line || line.length > 8192) throw new Error();
        const value = JSON.parse(line.slice(prefix.length));
        if (value?.error) return finish(observationError('SSH_TOOLCHAIN_FAILED'));
        finish(null, value);
      } catch {
        finish(observationError('SSH_TOOLCHAIN_RESPONSE_INVALID'));
      }
    };
    const timer = setTimeout(() => finish(observationError('SSH_TOOLCHAIN_TIMEOUT')), 255000);
    child.stdout.on('data', onData);
    child.once('close', onClose);
    child.once('error', onClose);
    const input = Buffer.from(`SETUP_TOOLCHAIN ${id} ${JSON.stringify(config)}\n`);
    child.stdin.write(input, error => {
      input.fill(0);
      if (error) onClose();
    });
  });
}

const pendingObservations = new WeakMap();

function observationError(code) {
  return Object.assign(new Error(code), { code });
}

function readObservation(value) {
  const shortText = (text, pattern) => typeof text === 'string' && text.length <= 100 && pattern.test(text) ? text : null;
  const number = (candidate, max) => Number.isSafeInteger(candidate) && candidate >= 0 && candidate <= max ? candidate : null;
  const observedAt = typeof value?.observed_at === 'string' && value.observed_at.length <= 32 ? Date.parse(value.observed_at) : NaN;
  if (!Number.isFinite(observedAt) || value.source !== 'ssh_mx_smi') throw observationError('SSH_NODE_OBSERVATION_INVALID');
  const total = number(value.memory_total_mib, 1024 * 1024);
  const used = number(value.memory_used_mib, total ?? 0);
  return {
    observed_at: new Date(observedAt).toISOString(),
    source: 'ssh_mx_smi',
    gpu_name: shortText(value.gpu_name, /^[a-zA-Z0-9 ._+()-]+$/),
    memory_total_mib: total || null,
    memory_used_mib: total ? used : null,
    gpu_utilization_pct: number(value.gpu_utilization_pct, 100),
    codex_installed: typeof value.codex_installed === 'boolean' ? value.codex_installed : null,
    codex_version: shortText(value.codex_version, /^[a-zA-Z0-9 ._+-]+$/),
    maca_version: shortText(value.maca_version, /^[0-9.]+$/),
    driver_version: shortText(value.driver_version, /^[0-9.]+$/)
  };
}

export function observeSshNode(child) {
  if (typeof child?.observeNode !== 'function' || !child.stdin?.writable || child.exitCode !== null || child.killed) {
    return Promise.reject(observationError('SSH_NODE_OBSERVATION_UNAVAILABLE'));
  }
  const existing = pendingObservations.get(child);
  if (existing) return existing;

  const id = randomBytes(16).toString('hex');
  const prefix = `SSH_OBSERVATION ${id} `;
  const task = new Promise((resolve, reject) => {
    let output = '';
    const finish = (error, value) => {
      clearTimeout(timer);
      child.stdout.off('data', onData);
      child.off('close', onClose);
      child.off('error', onClose);
      if (error) reject(error); else resolve(value);
    };
    const onClose = () => finish(observationError('SSH_TRANSPORT_CLOSED'));
    const onData = chunk => {
      output += chunk.toString('utf8');
      const lines = output.split('\n');
      output = lines.pop();
      if (output.startsWith(prefix) && output.length > 4096) return finish(observationError('SSH_NODE_OBSERVATION_INVALID'));
      for (const line of lines) {
        if (!line.startsWith(prefix)) continue;
        try {
          if (line.length > 4096) throw observationError('SSH_NODE_OBSERVATION_INVALID');
          const payload = JSON.parse(line.slice(prefix.length));
          if (payload?.error) throw observationError('SSH_NODE_OBSERVATION_FAILED');
          finish(null, readObservation(payload));
        } catch (error) {
          finish(observationError(error.code || 'SSH_NODE_OBSERVATION_INVALID'));
        }
        return;
      }
    };
    const timer = setTimeout(() => finish(observationError('SSH_NODE_OBSERVATION_TIMEOUT')), 17000);
    child.stdout.on('data', onData);
    child.once('close', onClose);
    child.once('error', onClose);
    child.stdin.write(`OBSERVE_NODE ${id}\n`, error => { if (error) onClose(); });
  }).finally(() => pendingObservations.delete(child));
  pendingObservations.set(child, task);
  return task;
}
