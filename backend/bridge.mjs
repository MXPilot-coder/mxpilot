import http from 'node:http';
import net from 'node:net';
import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile, mkdir, rename, stat, lstat } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { AdapterError, validateTarget, V1ControlPlaneAdapter, LegacyControlPlaneAdapter } from './adapters.mjs';
import { createPublisher } from './publisher.mjs';
import { assessImageCompatibility } from './image-compatibility.mjs';
import { readDiscoveryArchive } from './discovery-archive.mjs';
import { createSourceLibrary } from './source-library.mjs';
import { createInfraDiscovery } from './infra-discovery.mjs';
import { findSshPasswordClient, observeSshNode, spawnSshPasswordTunnel } from './ssh-transport.mjs';
import { checkControlPlaneApi } from './control-plane-health.mjs';
import { searchLocalGuides, validateResearch } from './local-research.mjs';
import { prepareMacaTask, readMacaWiki } from './maca-wiki.mjs';
import { createSshBatchQueue } from './ssh-batch.mjs';

const execAsync = promisify(execFile);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.json': 'application/json; charset=utf-8', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ts': 'text/plain; charset=utf-8' };
const fail = (status, code, message, details) => { throw new AdapterError(status, code, message, details); };
const forbidden = new Set(['password', 'private_key', 'token', 'api_key', 'secret', 'authorization', 'access_token']);
function noSecrets(value) { if (!value || typeof value !== 'object') return; for (const [k, v] of Object.entries(value)) { if (forbidden.has(k.toLowerCase())) fail(422, 'SECRET_INPUT_UNSUPPORTED', '此入口不接收密码、私钥或 token；请使用系统凭据流程'); if (v && typeof v === 'object') noSecrets(v); } }
const fingerprint = key => 'SHA256:' + createHash('sha256').update(Buffer.from(key, 'base64')).digest('base64').replace(/=+$/, '');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
async function saveJSON(file, value) { await mkdir(path.dirname(file), { recursive: true }); const temp = `${file}.${randomUUID()}.tmp`; await writeFile(temp, JSON.stringify(value, null, 2)); await rename(temp, file); }
async function readBody(req) { let size = 0, text = ''; for await (const chunk of req) { size += chunk.length; if (size > 1048576) fail(413, 'BODY_TOO_LARGE', '请求超过 1 MiB 限制'); text += chunk; } if (!text) return {}; try { return JSON.parse(text); } catch { fail(400, 'INVALID_JSON', '请求体不是有效 JSON'); } }
const record = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const SSH_CONNECT_ROUTE = /^\/local\/v1\/connections\/[^/]+\/connect$/;
const SSH_TOOLCHAIN_ROUTE = /^\/local\/v1\/connections\/[^/]+\/toolchain$/;
const TOOLCHAIN_VERSIONS = { codex: '0.167.2', claude: '2.1.322' };
const TOOLCHAIN_ERRORS = {
  SSH_TRANSPORT_CLOSED: 'SSH 会话已关闭。请重新连接后检查安装状态。',
  SSH_TOOLCHAIN_FAILED: '远端工具链执行失败。请检查节点的 Python 和 SSH 命令执行权限。',
  SSH_TOOLCHAIN_TIMEOUT: '远端安装或验证超时。请检查节点网络后重试。',
  SSH_TOOLCHAIN_RESPONSE_INVALID: '未收到完整的工具链回执。',
  TOOLCHAIN_INTERRUPTED: '本地 Bridge 曾中断，请重新连接节点并核对状态。',
  TOOLCHAIN_CREDENTIAL_REQUIRED: '该节点没有此网关的已保存凭据，请输入对应 API 密钥。',
  TOOLCHAIN_CREDENTIAL_IMPORT_FAILED: 'CLI 导入密钥失败。',
  TOOLCHAIN_CONFIG_UNVERIFIED: '专用配置或登录状态校验失败。',
  TOOLCHAIN_BUSY: '该节点正在安装或重新配置此工具。',
  TOOLCHAIN_HOST_UNSUPPORTED: '自动安装需要 Linux x86_64 节点。',
  TOOLCHAIN_INPUT_INVALID: '网关、模型或凭据格式不正确。',
  TOOLCHAIN_PROFILE_PATH_INVALID: '节点上的 MXPilot 配置目录不符合预期。',
  TOOLCHAIN_VERSION_UNVERIFIED: '已下载的 CLI 未通过固定版本校验。',
  TOOLCHAIN_DOWNLOAD_FAILED: '节点无法下载官方 npm 安装包。请检查节点网络。',
  TOOLCHAIN_DOWNLOAD_TIMEOUT: '节点下载官方 npm 安装包超时。',
  TOOLCHAIN_HASH_MISMATCH: '安装包或可执行文件的摘要校验失败。',
  TOOLCHAIN_ARCHIVE_INVALID: '官方安装包结构未通过校验。',
  TOOLCHAIN_ARCHIVE_TIMEOUT: '解包超时。',
  TOOLCHAIN_CLI_TIMEOUT: 'CLI 版本或认证验证超时。',
  TOOLCHAIN_MODEL_AUTH_REJECTED: '模型网关拒绝了认证，请核对该网关的密钥。',
  TOOLCHAIN_MODEL_NETWORK_ERROR: '当前节点无法连接模型网关。',
  TOOLCHAIN_MODEL_REJECTED: '网关拒绝请求，请核对模型名与接口协议。',
  TOOLCHAIN_MODEL_RESPONSE_INVALID: '网关响应未通过最小模型验证。',
  TOOLCHAIN_MODEL_TIMEOUT: '模型网关请求超时。',
  TOOLCHAIN_MODEL_UNAVAILABLE: '模型网关繁忙或当前模型不可用。',
  TOOLCHAIN_SETUP_FAILED: '安装或配置失败，请检查远端工作目录与节点环境。'
};
function toolchainError(code) {
  return { code, message: TOOLCHAIN_ERRORS[code], retryable: /TIMEOUT|NETWORK|UNAVAILABLE|BUSY|INTERRUPTED|DOWNLOAD_FAILED|TRANSPORT_CLOSED/.test(code) };
}
function toolchainConfig(body) {
  if (!record(body) || Object.keys(body).some(name => !['provider', 'base_url', 'model', 'expected_version'].includes(name)) ||
      typeof body.provider !== 'string' || !Object.hasOwn(TOOLCHAIN_VERSIONS, body.provider) ||
      typeof body.base_url !== 'string' || body.base_url.length > 512 ||
      typeof body.model !== 'string' || body.model !== body.model.trim() || !/^[A-Za-z0-9][A-Za-z0-9_.:/@+\-]{0,127}$/.test(body.model) ||
      (body.expected_version !== undefined && (!Number.isSafeInteger(body.expected_version) || body.expected_version < 0))) {
    fail(422, 'TOOLCHAIN_INPUT_INVALID', TOOLCHAIN_ERRORS.TOOLCHAIN_INPUT_INVALID);
  }
  const url = /^https:\/\/([A-Za-z0-9.:[\]-]+)(\/[A-Za-z0-9._~/-]*)?$/.exec(body.base_url);
  if (!url || body.base_url !== body.base_url.trim() || url[2]?.split('/').some(part => part === '.' || part === '..') || !URL.canParse(body.base_url) ||
      new URL(body.base_url).port === '0') fail(422, 'TOOLCHAIN_INPUT_INVALID', TOOLCHAIN_ERRORS.TOOLCHAIN_INPUT_INVALID);
  const target = new URL(body.base_url);
  let suffix = target.pathname.replace(/\/+$/, '');
  if (body.provider === 'claude' && suffix.endsWith('/v1')) suffix = suffix.slice(0, -3);
  if (body.provider === 'codex' && !suffix) suffix = '/v1';
  return { provider: body.provider, model: body.model, base_url: target.origin + suffix };
}
const SSH_HOST_KEY = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)) ([A-Za-z0-9+/]+={0,2})$/;
function parseSshCommand(value) {
  const invalid = () => fail(422, 'SSH_COMMAND_INVALID', '请粘贴 ssh 用户名@主机 -p 端口，或 ssh -p 端口 用户名@主机。');
  if (typeof value !== 'string' || value.length > 500 || /[\r\n]/.test(value)) invalid();
  const match = /^ssh[ \t]+(?:-p[ \t]+([0-9]{1,5})[ \t]+)?([A-Za-z0-9_.+-]{1,128})@([A-Za-z0-9._-]+|\[[0-9A-Fa-f:.]+\])(?:[ \t]+-p[ \t]+([0-9]{1,5}))?$/i.exec(value.trim());
  if (!match || (match[1] && match[4])) invalid();
  return { username: match[2], host: match[3].replace(/^\[|\]$/g, ''), port: Number(match[1] ?? match[4] ?? 22) };
}
const summaryText = (value, limit = 100) => typeof value === 'string' && value.length <= limit && /^[A-Za-z0-9 ._+:/()@-]+$/.test(value) ? value : null;
const summaryTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
async function readLocalSummary(dataDir, name) {
  try { const file = path.join(dataDir, name), info = await lstat(file); if (!info.isFile() || info.isSymbolicLink() || info.size > 65536) return null; const value = JSON.parse(await readFile(file, 'utf8')); return record(value) ? value : null; } catch { return null; }
}
async function readinessSummary(dataDir) {
  const probe = await readLocalSummary(dataDir, 'environment-probe.json');
  const digest = value => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value) ? value : null;
  const imageReference = value => typeof value === 'string' && value.length <= 255 && /^[a-zA-Z0-9._:/-]+@sha256:[a-f0-9]{64}$/.test(value) ? value : null;
  const environment = probe ? {
    captured_at: summaryTime(probe.captured_at), os: summaryText(probe.os), architecture: summaryText(probe.architecture),
    maca_version: summaryText(probe.maca_version ?? probe.maca_sdk), driver_version: summaryText(probe.driver_version), python: summaryText(probe.python),
    packages: { torch: summaryText(probe.packages?.torch), triton: summaryText(probe.packages?.triton) },
    image: { reference: imageReference(probe.image?.reference), digest: digest(probe.image?.digest) },
    devices: Array.isArray(probe.devices) ? probe.devices.slice(0, 16).map(device => ({ name: summaryText(device?.name), memory_gib: typeof device?.memory_gib === 'number' && Number.isFinite(device.memory_gib) && device.memory_gib > 0 ? device.memory_gib : null })) : []
  } : null;
  return { schema_version: 1, heartbeat: { scope: 'remote_task', registration: null, interval_seconds: 900, scheduler: 'remote_runner', scheduler_live_status: 'not_connected', local_heartbeat: 'disabled', activation: 'task_lifecycle', os_supervisor: 'not_installed', remote_watchdog: 'not_connected' }, agent: { status: 'unknown', reason: 'no_trusted_observation' }, environment, image_preflight: { available: true, evidence_scope: 'supplied_metadata_only', dispatch_authorized: false } };
}
function send(res, status, body, headers = {}) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers }); res.end(JSON.stringify(body)); }
function validateForwardTarget(value) {
  if (typeof value !== 'string' || !/^(127\.0\.0\.1|localhost):[1-9][0-9]{0,4}$/.test(value) || Number(value.split(':')[1]) > 65535) {
    fail(422, 'TUNNEL_TARGET_INVALID', '远端控制面地址须为 localhost 或 127.0.0.1，端口为 1–65535。');
  }
  return value;
}
function validateConnection(body) {
  if (!record(body)) fail(422, 'CONNECTION_INVALID', '连接配置必须为对象');
  noSecrets(body);
  if (!['ssh', 'https'].includes(body.transport)) fail(422, 'TRANSPORT_INVALID', 'transport 必须为 ssh 或 https');
  if (Object.hasOwn(body, 'ssh_command')) {
    if (body.transport !== 'ssh' || ['host','username','port'].some(key => Object.hasOwn(body,key))) fail(422, 'SSH_COMMAND_INVALID', 'SSH 指令与主机、端口、用户名字段不可混用');
    body = { ...body, ...parseSshCommand(body.ssh_command) };
  }
  const host = String(body.host || '');
  if (!host || host.startsWith('-') || !/^[A-Za-z0-9.:[\]_-]+$/.test(host) || host.length > 253) fail(422, 'HOST_INVALID', '主机名格式不合法');
  const port = Number(body.port ?? (body.transport === 'ssh' ? 22 : 443));
  if (!Number.isInteger(port) || port < 1 || port > 65535) fail(422, 'PORT_INVALID', '端口范围为 1–65535');
  if (body.transport === 'ssh' && !/^[a-zA-Z0-9_.+-]{1,128}$/.test(body.username || '')) fail(422, 'USERNAME_INVALID', '请输入合法 SSH 用户名');
  if (body.credential_ref && (body.credential_ref.store !== 'local_os_keychain' || typeof body.credential_ref.id !== 'string')) fail(422, 'CREDENTIAL_SCOPE_INVALID', '本机 SSH 只接受 local_os_keychain 凭据引用');
  const control_plane_target = validateForwardTarget(body.control_plane_target || '127.0.0.1:8000');
  return { label: String(body.label || host).slice(0, 100), transport: body.transport, host, port, username: body.username || '', credential_ref: body.credential_ref || null, control_plane_target };
}

const SSH_PASSWORD_ERRORS = {
  SSH_HOST_KEY_CHANGED: '远端主机密钥与已核实指纹不一致，请重新探测并核对。',
  SSH_HOST_KEY_UNSUPPORTED: '密码认证组件不支持已固定的主机密钥类型。',
  SSH_AUTH_FAILED: '远端拒绝了密码认证，请核对实例用户名与密码。',
  SSH_PASSWORD_AUTH_UNSUPPORTED: '远端没有提供 SSH 密码认证。',
  SSH_PASSWORD_CLIENT_UNAVAILABLE: '本机 Python SSH 组件不可用。',
  SSH_INPUT_INVALID: 'SSH 连接参数无效。',
  SSH_CONNECTION_REFUSED: '远端拒绝了 SSH 端口连接。',
  SSH_CONNECT_TIMEOUT: 'SSH 握手或认证超时，请检查实例与网络状态。',
  SSH_TRANSPORT_CLOSED: '远端在建立隧道前关闭了 SSH 会话，请检查平台上的实例状态。',
  SSH_CONNECT_FAILED: '无法完成 SSH 连接，请检查实例和本机 SSH 组件。'
};

function waitForPasswordTunnel(child) {
  return new Promise((resolve, reject) => {
    let output = '', status = '';
    const finish = (error, port) => {
      clearTimeout(timer);
      child.stdout.off('data', readOutput);
      child.stderr.off('data', readError);
      child.off('close', closed);
      child.off('error', failed);
      child.stdout.resume();
      child.stderr.resume();
      if (error) reject(error); else resolve(port);
    };
    const failure = code => new AdapterError(503, code, SSH_PASSWORD_ERRORS[code]);
    const readOutput = value => {
      output = (output + value).slice(-256);
      const port = Number(/(?:^|\n)SSH_READY ([0-9]{1,5})\r?\n/.exec(output)?.[1]);
      if (port > 0 && port <= 65535) finish(null, port);
    };
    const readError = value => { status = (status + value).slice(-256); };
    const closed = () => {
      const code = status.trim();
      finish(failure(Object.hasOwn(SSH_PASSWORD_ERRORS, code) ? code : 'SSH_CONNECT_FAILED'));
    };
    const failed = () => finish(failure('SSH_CONNECT_FAILED'));
    const timer = setTimeout(() => finish(failure('SSH_CONNECT_TIMEOUT')), 25000);
    child.stdout.setEncoding('utf8').on('data', readOutput);
    child.stderr.setEncoding('utf8').on('data', readError);
    child.once('close', closed);
    child.once('error', failed);
  });
}

function stopTunnel(child) {
  if (!child) return;
  if (child.stdin) child.stdin.destroy();
  else child.kill();
}

export async function createBridge({ root, dataDir = path.join(root, '.data'), mock, fetchImpl = fetch } = {}) {
  // Mock exists only when a test explicitly supplies its control plane.
  const allowMock = Boolean(mock);
  await mkdir(dataDir, { recursive: true });
  const sourceLibrary = createSourceLibrary({dataDir,fetchImpl});
  const publisher = await createPublisher({ dataDir, fetchImpl });
  const configFile = path.join(dataDir, 'bridge-config.json');
  let config = { version: 1, mode: allowMock ? 'mock' : 'legacy', target_url: '', connections: [], operations: {}, idempotency: {} };
  try { const saved = JSON.parse(await readFile(configFile, 'utf8')); noSecrets(saved); const target = validateTarget(saved.target_url); config = { ...config, ...saved, target_url: target }; } catch { /* Invalid persisted configuration never grants access. */ }
  if (!(allowMock ? ['mock', 'v1', 'legacy'] : ['v1', 'legacy']).includes(config.mode)) config.mode = 'legacy';
  config.local_research = { plans: [], notes: [], models: [], ...config.local_research };
  const sessions = new Map(), tunnels = new Map(), tunnelApiChecks = new Map();
  let sshAvailable = false;
  try { await execAsync('ssh', ['-V'], { timeout: 3000, windowsHide: true }); sshAvailable = true; } catch (e) { sshAvailable = String(e.stderr || '').includes('OpenSSH'); }
  const sshPasswordClient = sshAvailable ? await findSshPasswordClient() : null;
  let saveQueue = Promise.resolve(), localQueue = Promise.resolve();
  const persist = () => { const snapshot = structuredClone(config); const pending = saveQueue.then(() => saveJSON(configFile, snapshot)); saveQueue = pending.catch(() => {}); return pending; };
  let recoveredSetup = false;
  for (const operation of Object.values(config.operations)) {
    if (operation?.kind !== 'ssh_toolchain_setup' || !['queued', 'running'].includes(operation.status)) continue;
    operation.status = 'failed';
    operation.error = toolchainError('TOOLCHAIN_INTERRUPTED');
    operation.finished_at = new Date().toISOString();
    recoveredSetup = true;
  }
  if (recoveredSetup) await persist();
  const settings = () => ({ mode: config.mode, target_url: config.target_url, version: config.version, contract_version: 'console-api-v1-draft', remote_authentication: 'unconfigured' });
  const caps = () => ({ bridge_version: '0.2.0', loopback_only: true, mock_enabled: allowMock, connection_modes: allowMock ? ['mock', 'v1', 'legacy'] : ['v1', 'legacy'], ssh_client: sshAvailable ? 'supported' : 'unavailable', ssh_authentication: sshPasswordClient ? 'password_or_ssh_agent_or_existing_key' : 'existing_ssh_agent_or_key_only', ssh_password: sshPasswordClient ? 'supported' : 'unavailable', os_keychain: 'unavailable', credential_import: 'unavailable', ssh: { status: sshAvailable ? 'supported' : 'unavailable', reason: sshPasswordClient ? '固定主机密钥；密码仅用于本次连接，也支持本机 SSH 密钥' : '固定主机密钥；密码登录需要本机 Python 和 Paramiko' }, keychain: { status: 'unavailable', reason: '尚未接入系统密钥库' }, transports: ['https', ...(sshAvailable ? ['ssh'] : [])] });
  const connections = () => {
    const lastSshConnections = new Map();
    for (const operation of Object.values(config.operations)) {
      if (!record(operation)) continue;
      const {resource_id,status,result,created_at} = operation;
      if (status!=='succeeded' || result?.connected!==true ||
          !['ephemeral_password','ssh_agent_or_existing_key'].includes(result.authentication) ||
          !Number.isFinite(Date.parse(created_at))) continue;
      const previous = lastSshConnections.get(resource_id);
      if (!previous || Date.parse(created_at)>Date.parse(previous.connected_at)) {
        lastSshConnections.set(resource_id,{connected_at:created_at,authentication:result.authentication});
      }
    }
    return config.connections.map(({ observed_key, trusted_key, local_forward_url, ...item }) => {
      const tunnel = tunnels.get(item.id);
      const connected = item.transport === 'ssh' ? Boolean(tunnel) : item.status === 'connected';
      const control_plane = tunnel && tunnelApiChecks.get(item.id) || { status: 'unchecked', mode: null, checked_at: null, message: connected ? '可检查该节点的控制面端口和协议。' : '建立 SSH 隧道后可检查控制面 API。' };
      const toolchain_operations = Object.fromEntries(Object.entries(item.toolchain_operations || {})
        .filter(([provider, id]) => Object.hasOwn(TOOLCHAIN_VERSIONS, provider) && Object.hasOwn(config.operations, id))
        .map(([provider, id]) => [provider, config.operations[id]]));
      return { ...item, status: !connected && item.status === 'connected' ? 'disconnected' : item.status, ...(connected && local_forward_url ? { local_forward_url } : {}), connected, control_plane, can_observe: item.trust_status === 'trusted' && typeof tunnel?.observeNode === 'function', can_setup_toolchain: item.trust_status === 'trusted' && typeof tunnel?.setupToolchain === 'function', can_run_ssh_batch: item.trust_status === 'trusted' && typeof tunnel?.batchRequest === 'function', toolchain_operations, host_key_status: item.trust_status || 'unverified', ...(lastSshConnections.has(item.id) ? {last_ssh_connection:lastSshConnections.get(item.id)} : {}) };
    });
  };
  const connectionSummary = id => connections().find(item => item.id === id);
  const sshBatches = await createSshBatchQueue({
    root,dataDir,publisher,getPlan:id=>config.local_research.plans.find(plan=>plan.id===id),
    transport:id=>{
      const item=config.connections.find(connection=>connection.id===id);
      const tunnel=tunnels.get(id);
      return item?.trust_status==='trusted' && typeof tunnel?.batchRequest==='function' ? tunnel : null;
    },
  });
  const infraDiscovery=createInfraDiscovery({dataDir,sourceLibrary,sshBatches,publisher,connections});
  const activeTunnelMissing = () => {
    if (!config.active_connection_id) return false;
    const active = config.connections.find(item => item.id === config.active_connection_id);
    return !tunnels.has(config.active_connection_id) || active?.local_forward_url !== config.target_url || active?.trust_status !== 'trusted';
  };
  async function inspectTunnelApi(item, mode) {
    const tunnel = tunnels.get(item.id);
    if (!tunnel || !item.local_forward_url || item.trust_status !== 'trusted') fail(409, 'SSH_TUNNEL_REQUIRED', '请先建立主机指纹已核实的 SSH 隧道。');
    const result = await checkControlPlaneApi(item.local_forward_url, {
      mode, label: '远端 ' + item.control_plane_target, fetchImpl
    });
    if (tunnels.get(item.id) !== tunnel) fail(409, 'SSH_TUNNEL_CLOSED', '检查时 SSH 隧道已关闭，请重新连接。');
    tunnelApiChecks.set(item.id, result);
    return result;
  }
  async function currentControlPlaneStatus() {
    const { mode, target_url } = settings();
    const result = mode === 'mock'
      ? { status: 'unchecked', mode, endpoint: null, checked_at: null, message: '当前为测试模式。' }
      : activeTunnelMissing()
        ? { status: 'unreachable', mode, endpoint: null, checked_at: new Date().toISOString(), message: '当前控制面绑定的 SSH 隧道已关闭，请重新连接并检查 API。' }
        : await checkControlPlaneApi(target_url, { mode, fetchImpl });
    return { status: 200, body: { ...result, target_url } };
  }
  const withLocalQueue = action => { const pending = localQueue.then(action); localQueue = pending.catch(() => {}); return pending; };
  const localRequest = input => {
    // Source Library writes use their own lock. Its network calls must not block local settings.
    if (input.pathname === '/local/v1/ssh-batches' || input.pathname.startsWith('/local/v1/ssh-batches/') ||
        input.pathname === '/local/v1/discovery/infra' ||
        (input.method === 'GET' && input.pathname === '/local/v1/control-plane/status') ||
        (input.method === 'POST' && ['/local/v1/source-library/search', '/local/v1/source-library/preview', '/local/v1/source-library/import'].includes(input.pathname))) {
      return localRequestUnsafe(input);
    }
    return withLocalQueue(() => localRequestUnsafe(input));
  };
  async function runToolchain(operation, tunnel, profile) {
    let result, failure;
    const { provider, model, base_url } = profile;
    try {
      const pending = tunnel.setupToolchain(profile);
      delete profile.api_key;
      const raw = await pending;
      if (!record(raw) || raw.provider !== provider || raw.model !== model ||
          !['installed', 'configured', 'model_verified'].every(field => typeof raw[field] === 'boolean') ||
          (raw.installed ? raw.version !== TOOLCHAIN_VERSIONS[provider] : raw.version != null) ||
          (raw.configured && !raw.installed) || (raw.model_verified && !raw.configured)) {
        throw new Error('SSH_TOOLCHAIN_RESPONSE_INVALID');
      }
      result = { provider, model, base_url, installed: raw.installed, configured: raw.configured, model_verified: raw.model_verified, version: raw.version };
      if (!result.model_verified) {
        const code = typeof raw.code === 'string' && raw.code.startsWith('TOOLCHAIN_') && Object.hasOwn(TOOLCHAIN_ERRORS, raw.code) ? raw.code : 'TOOLCHAIN_SETUP_FAILED';
        result.code = code;
        failure = toolchainError(code);
      }
    } catch (error) {
      const code = ['SSH_TRANSPORT_CLOSED', 'SSH_TOOLCHAIN_FAILED', 'SSH_TOOLCHAIN_TIMEOUT', 'SSH_TOOLCHAIN_RESPONSE_INVALID'].includes(error.code || error.message)
        ? error.code || error.message : 'SSH_TOOLCHAIN_FAILED';
      failure = toolchainError(code);
    } finally {
      delete profile.api_key;
    }
    return withLocalQueue(async () => {
      operation.status = failure ? 'failed' : 'succeeded';
      operation.finished_at = new Date().toISOString();
      if (result) operation.result = result;
      if (failure) operation.error = failure;
      await persist();
    });
  }
  async function localRequestUnsafe({ method, pathname, body, key, sshPassword, gatewayKey, publisherToken }) {
    if (pathname === '/local/v1/ssh-batches' || pathname.startsWith('/local/v1/ssh-batches/')) {
      return sshBatches.request({method,pathname,body,key});
    }
    if (!allowMock && ((pathname === '/local/v1/demo/actions') || (['POST', 'PUT'].includes(method) && ['/local/v1/settings', '/local/v1/config'].includes(pathname) && body?.mode === 'mock'))) fail(409, 'MOCK_DISABLED', '此控制台仅使用真实接入，模拟模式与演示执行已停用');
    if (method === 'GET' && pathname === '/local/v1/discovery/archive') {
      try { return { status: 200, body: await readDiscoveryArchive({ root, dataDir }) }; }
      catch { fail(503, 'DISCOVERY_ARCHIVE_INVALID', '本地检索档案暂不可读；原记录保持不变，请核对档案与备份。'); }
    }
    if (method==='GET' && pathname==='/local/v1/discovery/infra') return {status:200,body:{scan:await infraDiscovery.latest()}};
    if (method==='POST' && pathname==='/local/v1/discovery/infra') return {status:200,body:await infraDiscovery.run(body,key)};
    if (method === 'GET' && pathname === '/local/v1/readiness') return { status: 200, body: await readinessSummary(dataDir) };
    if (method === 'GET' && pathname === '/local/v1/control-plane/status') return currentControlPlaneStatus();
    if (method === 'GET' && pathname === '/local/v1/source-library') return {status:200,body:await sourceLibrary.list()};
    if (method === 'POST' && pathname === '/local/v1/source-library/search') {
      return {status:200,body:await sourceLibrary.searchRepositories(body?.query)};
    }
    if (method === 'POST' && pathname === '/local/v1/source-library/preview') { noSecrets(body);return {status:200,body:await sourceLibrary.preview(body)}; }
    if (method === 'POST' && pathname === '/local/v1/source-library/import') {
      noSecrets(body);const result=await sourceLibrary.import(body,key);
      return {status:result.created?201:200,body:result};
    }
    if (method === 'GET' && pathname === '/local/v1/research') {
      return { status: 200, body: { ...config.local_research, scope: 'local_research' } };
    }
    if (method === 'POST' && pathname === '/local/v1/research/search') {
      return { status: 200, body: await searchLocalGuides(root,body?.query) };
    }
    if (method === 'GET' && pathname === '/local/v1/maca-wiki') {
      return { status: 200, body: await readMacaWiki({ root, dataDir }) };
    }
    if (method === 'POST' && pathname === '/local/v1/maca-wiki/prepare') {
      const plan = config.local_research.plans.find(item => item.id === body?.plan_id && item.status === 'frozen');
      if (!plan) fail(404, 'LOCAL_PLAN_NOT_FOUND', '请先保存并固定本地迁移计划。');
      return { status: 200, body: prepareMacaTask(plan, body, await readMacaWiki({ root, dataDir })) };
    }
    if (method === 'POST' && pathname === '/local/v1/images/check') {
      if (!record(body) || !record(body.project) || !record(body.image) || !record(body.worker) || (body.compatibility_rules !== undefined && !Array.isArray(body.compatibility_rules))) fail(422, 'IMAGE_CHECK_INPUT_INVALID', '预检需要 project、image、worker 对象和可选 compatibility_rules 数组');
      return { status: 200, body: { ...assessImageCompatibility(body), dispatch_authorized: false } };
    }
    const signature = JSON.stringify({ method, pathname, body, ...(sshPassword === undefined ? {} : { password_auth: true }), ...(gatewayKey === undefined ? {} : { gateway_auth: true }) });
    if (method !== 'GET' && Object.hasOwn(config.idempotency, key)) {
      const prior = config.idempotency[key];
      if (prior.signature !== signature) fail(409, 'IDEMPOTENCY_CONFLICT', '相同幂等键不能用于不同操作');
      if (SSH_CONNECT_ROUTE.test(pathname) && config.connections.some(item => item.id === prior.result?.body?.resource_id && item.transport === 'ssh' && !tunnels.has(item.id))) fail(409, 'SSH_TUNNEL_CLOSED', '上一次 SSH 隧道已关闭，请重新连接。');
      return prior.result;
    }
    if (pathname.startsWith('/local/v1/publisher/')) return publisher.request({ method, pathname, body, key, publisherToken });
    const researchRoute = /^\/local\/v1\/research\/(plans|notes|models)(?:\/([0-9a-f-]{36})(?:\/(freeze))?)?$/.exec(pathname);
    if (method === 'POST' && researchRoute) {
      const [, kind, id, action] = researchRoute;
      const previous = config.local_research[kind];
      const existing = id && previous.find(item => item.id === id);
      if (!record(body)) fail(422, 'LOCAL_RESEARCH_INVALID', '请输入有效的本地研究记录。');
      if (id && !existing) fail(404, 'LOCAL_RESEARCH_NOT_FOUND', '本地研究记录不存在。');
      if (existing && body.expected_version !== existing.version) fail(409, 'VERSION_CONFLICT', '本地记录已更新，请刷新后重试。');
      if (existing?.status === 'frozen') fail(409, 'LOCAL_PLAN_FROZEN', '已固定的计划保留原输入。可以新建计划记录修改。');
      if (action && (kind !== 'plans' || !existing.source_commit)) fail(422, 'LOCAL_PLAN_COMMIT_REQUIRED', '固定计划前需要填写完整的源码提交。');
      const values = action ? {} : validateResearch(body, kind);
      const now = new Date().toISOString();
      const row = {
        ...existing, ...values, id: existing?.id || randomUUID(), created_at: existing?.created_at || now,
        updated_at: now, version: (existing?.version || 0) + 1,
        ...(kind === 'plans' ? { status: action ? 'frozen' : 'draft', dispatch_authorized: false } : {}),
      };
      const response = { status: existing ? 200 : 201, body: row };
      config.local_research[kind] = existing ? previous.map(item => item.id === id ? row : item) : [row, ...previous];
      Object.defineProperty(config.idempotency, key, { value: { signature, result: response }, writable: true, enumerable: true, configurable: true });
      try { await persist(); }
      catch (error) {
        config.local_research[kind] = previous;
        delete config.idempotency[key];
        throw error;
      }
      return response;
    }
    let result;
    const op = (resourceId, value) => { const id = 'local_op_' + randomUUID(); config.operations[id] = { id, status: 'succeeded', resource_id: resourceId, result: value, created_at: new Date().toISOString() }; return { status: 202, body: { operation_id: id, resource_id: resourceId, status: 'queued' } }; };
    if (method === 'GET' && pathname === '/local/v1/capabilities') return { status: 200, body: caps() };
    if (method === 'GET' && ['/local/v1/settings', '/local/v1/config'].includes(pathname)) return { status: 200, body: settings() };
    if (['POST', 'PUT'].includes(method) && ['/local/v1/settings', '/local/v1/config'].includes(pathname)) {
      noSecrets(body); if (body.expected_version !== config.version) fail(409, 'VERSION_CONFLICT', '连接配置已经变化，请重新读取', { current_version: config.version });
      if (!(allowMock ? ['mock', 'v1', 'legacy'] : ['v1', 'legacy']).includes(body.mode)) fail(422, 'MODE_INVALID', allowMock ? '选择 mock、v1 或 legacy 模式' : '选择 v1 或 legacy 真实接入模式');
      const target = validateTarget(body.target_url || ''); if (allowMock && body.mode !== 'mock' && !target) fail(422, 'TARGET_REQUIRED', '连接模式需要控制面地址');
      config.mode = body.mode; config.target_url = target; delete config.active_connection_id; config.version += 1; result = { status: 200, body: settings() };
    } else if (method === 'GET' && pathname === '/local/v1/connections') return { status: 200, body: { items: connections(), next_cursor: null } };
    else if (method === 'POST' && pathname === '/local/v1/connections') {
      const value = validateConnection(body), item = { ...value, id: 'connection_' + randomUUID(), version: 1, status: 'disconnected', trust_status: value.transport === 'ssh' ? 'unverified' : 'tls_on_connect', observed_fingerprint: null, trusted_fingerprint: null };
      config.connections.push(item); result = { status: 201, body: connections().find(c => c.id === item.id) };
    } else if (method === 'GET' && /^\/local\/v1\/operations\/[^/]+$/.test(pathname)) {
      const value = config.operations[pathname.split('/').at(-1)]; if (!value) fail(404, 'OPERATION_NOT_FOUND', '操作不存在'); return { status: 200, body: value };
    } else if (method === 'POST' && SSH_TOOLCHAIN_ROUTE.test(pathname)) {
      const profile = toolchainConfig(body);
      const id = pathname.split('/').at(-2), item = config.connections.find(connection => connection.id === id);
      if (!item || item.transport !== 'ssh') fail(404, 'CONNECTION_NOT_FOUND', 'SSH 连接不存在');
      if (body.expected_version !== undefined && body.expected_version !== item.version) fail(409, 'VERSION_CONFLICT', '连接版本已变化');
      const tunnel = tunnels.get(id);
      if (item.trust_status !== 'trusted' || typeof tunnel?.setupToolchain !== 'function') fail(409, 'SSH_TOOLCHAIN_UNAVAILABLE', '请先建立主机指纹已核实的 SSH 密码连接。');
      if (Object.values(item.toolchain_operations || {}).some(id => ['queued', 'running'].includes(config.operations[id]?.status))) {
        fail(409, 'TOOLCHAIN_BUSY', TOOLCHAIN_ERRORS.TOOLCHAIN_BUSY);
      }
      const operation = { id: 'local_op_' + randomUUID(), kind: 'ssh_toolchain_setup', status: 'running', resource_id: id, created_at: new Date().toISOString(), result: profile };
      const response = { status: 202, body: { operation_id: operation.id, resource_id: id, status: 'queued' } };
      const previous = item.toolchain_operations;
      item.toolchain_operations = { ...previous, [profile.provider]: operation.id };
      config.operations[operation.id] = operation;
      Object.defineProperty(config.idempotency, key, { value: { signature, result: response }, writable: true, enumerable: true, configurable: true });
      try { await persist(); }
      catch (error) {
        item.toolchain_operations = previous;
        delete config.operations[operation.id];
        delete config.idempotency[key];
        throw error;
      }
      const remoteInput = { ...profile, ...(gatewayKey === undefined ? {} : { api_key: gatewayKey }) };
      runToolchain(operation, tunnel, remoteInput).catch(() => {});
      return response;
    } else if (method === 'POST' && /^\/local\/v1\/connections\/[^/]+\/activate$/.test(pathname)) {
      const id = pathname.split('/').at(-2), item = config.connections.find(connection => connection.id === id);
      if (!item || item.transport !== 'ssh') fail(404, 'CONNECTION_NOT_FOUND', 'SSH 连接不存在');
      if (!record(body)) fail(422, 'CONNECTION_INVALID', '切换请求必须为对象');
      if (body.expected_version !== config.version) fail(409, 'VERSION_CONFLICT', '控制面配置已变化，请重新读取');
      if (!['legacy','v1'].includes(body.mode)) fail(422, 'MODE_INVALID', '选择 Legacy 或 V1 接口协议');
      const check = await inspectTunnelApi(item, body.mode);
      if (check.status !== 'ready') fail(409, 'SSH_CONTROL_PLANE_UNAVAILABLE', check.message, { control_plane: check });
      config.mode = body.mode; config.target_url = item.local_forward_url; config.active_connection_id = id; config.version += 1;
      result = { status: 200, body: settings() };
    } else if (method === 'POST' && /^\/local\/v1\/connections\/[^/]+\/(probe|trust|connect|disconnect|check-api|observe|target)$/.test(pathname)) {
      const parts = pathname.split('/'), action = parts.at(-1), id = parts.at(-2), item = config.connections.find(c => c.id === id); if (!item) fail(404, 'CONNECTION_NOT_FOUND', '连接不存在');
      if (!record(body)) fail(422, 'CONNECTION_INVALID', '连接操作请求必须为对象');
      if (sshPassword !== undefined && item.transport !== 'ssh') fail(422, 'SECRET_INPUT_UNSUPPORTED', '密码只能用于 SSH 登录');
      if (body.expected_version !== undefined && body.expected_version !== item.version) fail(409, 'VERSION_CONFLICT', '连接版本已变化');
      if (action === 'check-api') {
        await inspectTunnelApi(item);
        return { status: 200, body: connectionSummary(id) };
      } else if (action === 'observe') {
        const tunnel = tunnels.get(id);
        if (item.trust_status !== 'trusted' || typeof tunnel?.observeNode !== 'function') fail(409, 'SSH_OBSERVATION_UNAVAILABLE', '请先建立支持节点探测的 SSH 密码连接。');
        let observation;
        try { observation = await observeSshNode(tunnel); }
        catch { fail(503, 'SSH_OBSERVATION_FAILED', '未能从该 SSH 会话读到完整探测结果。请确认实例允许 SSH 命令执行后重试。'); }
        if (tunnels.get(id) !== tunnel) fail(409, 'SSH_TUNNEL_CLOSED', '检查时 SSH 隧道已关闭，请重新连接。');
        item.observation = observation;
        await persist();
        return { status: 200, body: connectionSummary(id) };
      } else if (action === 'target') {
        if (item.transport !== 'ssh') fail(422, 'TRANSPORT_INVALID', '只有 SSH 连接可修改转发目标。');
        if (body.expected_version !== item.version) fail(409, 'VERSION_CONFLICT', '连接版本已变化，请刷新后重试。');
        const target = validateForwardTarget(body.control_plane_target);
        if (tunnels.has(id)) fail(409, 'SSH_DISCONNECT_REQUIRED', '请先断开 SSH，再更新转发目标并重新连接。');
        item.control_plane_target = target;
        item.version += 1;
        tunnelApiChecks.delete(id);
        result = { status: 200, body: connectionSummary(id) };
      } else if (action === 'probe') {
        if (item.transport === 'ssh') {
          if (!sshAvailable) fail(503, 'SSH_CLIENT_UNAVAILABLE', '没有可用 OpenSSH 客户端');
          let stdout; try { ({ stdout } = await execAsync('ssh-keyscan', ['-T', '5', '-p', String(item.port), item.host], { timeout: 8000, windowsHide: true, maxBuffer: 262144 })); } catch { fail(503, 'SSH_PROBE_FAILED', 'SSH 主机探测失败，请确认地址、端口与网络'); }
          const keys = stdout.split(/\r?\n/).filter(line => line && !line.startsWith('#')).map(line => line.trim().split(/\s+/).slice(1,3).join(' ')).filter(key => SSH_HOST_KEY.test(key));
          const preferred = item.trusted_key?.split(' ')[0] || 'ssh-ed25519';
          const observed = keys.find(key => key.startsWith(preferred+' ')) || keys[0];
          if (!observed) fail(503, 'SSH_HOST_KEY_MISSING', '没有取得可验证的 SSH 主机密钥');
          item.observed_key = observed; item.observed_fingerprint = fingerprint(observed.split(' ')[1]);
          item.trust_status = item.trusted_fingerprint ? (item.trusted_fingerprint === item.observed_fingerprint ? 'trusted' : 'changed') : 'unverified'; item.status = item.trust_status === 'changed' ? 'blocked_host_key_changed' : 'probed';
          if (item.trust_status === 'changed') {
            stopTunnel(tunnels.get(id)); tunnels.delete(id); tunnelApiChecks.delete(id); delete item.local_forward_url;
          }
        } else {
          const target = validateTarget(`https://${item.host}:${item.port}`); try { await new V1ControlPlaneAdapter(target, { fetchImpl }).request({ path: '/api/v1/capabilities' }); } catch { fail(503, 'HTTPS_PROBE_FAILED', 'HTTPS / API 无法验证；未绕过证书检查'); } item.status = 'probed';
        }
        item.version += 1; result = op(id, connections().find(c => c.id === id));
      } else if (action === 'trust') {
        if (body.expected_version !== item.version) fail(409, 'VERSION_CONFLICT', '重新读取连接版本后核实主机指纹');
        if (!body.verification_note?.trim() || body.observed_fingerprint !== item.observed_fingerprint || !item.observed_key) fail(422, 'HOST_KEY_VERIFICATION_REQUIRED', '必须核对当前指纹并记录核实依据');
        item.trusted_fingerprint = item.observed_fingerprint; item.trusted_key = item.observed_key; item.trust_status = 'trusted'; item.verification_note = body.verification_note.slice(0, 300); item.version += 1;
        const hostLabel = item.port === 22 ? item.host : `[${item.host}]:${item.port}`;
        await writeFile(path.join(dataDir, `${item.id}.known_hosts`), `${hostLabel} ${item.trusted_key}\n`);
        result = { status: 200, body: connections().find(c => c.id === id) };
      } else if (action === 'disconnect') { stopTunnel(tunnels.get(id)); tunnels.delete(id); tunnelApiChecks.delete(id); item.status = 'disconnected'; delete item.local_forward_url; item.version += 1; result = op(id, { disconnected: true, remote_tasks_cancelled: false }); }
      else if (item.transport === 'ssh') {
        if (item.trust_status !== 'trusted' || !SSH_HOST_KEY.test(item.trusted_key || '')) fail(409, 'HOST_KEY_UNVERIFIED', '先核实并固定主机指纹；变化指纹不能自动接受');
        if (!sshAvailable) fail(503, 'SSH_CLIENT_UNAVAILABLE', '没有可用 OpenSSH 客户端');
        if (item.credential_ref) fail(503, 'KEYCHAIN_IMPORT_UNAVAILABLE', '此版本无法解析密钥库引用；可使用已在本机配置的 OpenSSH ssh-agent');
        const passwordAuth = sshPassword !== undefined;
        if (passwordAuth && !sshPasswordClient) fail(503, 'SSH_PASSWORD_UNAVAILABLE', '本机需要可用的 Python 与 Paramiko 才能使用密码认证。');
        if (tunnels.has(id) && sshPassword !== undefined) fail(409, 'SSH_ALREADY_CONNECTED', '隧道已经建立，请勿重新提交密码。');
        if (tunnels.has(id)) result = op(id, { connected: true, target_url: item.local_forward_url });
        else {
          const hostLabel = item.port === 22 ? item.host : `[${item.host}]:${item.port}`;
          const hostFile = path.join(dataDir, `${id}.known_hosts`); await writeFile(hostFile, `${hostLabel} ${item.trusted_key}\n`);
          const targetPort = Number(item.control_plane_target.split(':')[1]);
          let localPort = 0, child;
          if (passwordAuth) {
            child = spawnSshPasswordTunnel(sshPasswordClient, { host:item.host, port:item.port, username:item.username, hostKey:item.trusted_key, password:sshPassword, localPort:0, targetPort });
            sshPassword = undefined;
          }
          else {
            localPort = await new Promise((resolve, reject) => { const socket = net.createServer(); socket.once('error', reject); socket.listen(0, '127.0.0.1', () => { const port = socket.address().port; socket.close(() => resolve(port)); }); });
            const args = ['-F', 'none', '-N', '-o', 'BatchMode=yes', '-o', 'GlobalKnownHostsFile=none', '-o', 'UpdateHostKeys=no', '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${hostFile}`, '-o', 'ExitOnForwardFailure=yes', '-o', 'ConnectTimeout=6', '-p', String(item.port), '-L', `127.0.0.1:${localPort}:127.0.0.1:${targetPort}`, '-l', item.username, item.host];
            child = spawn('ssh', args, { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] });
          }
          let exited = false;
          child.once('error', () => { exited = true; });
          child.once('exit', () => {
            exited = true;
            if (tunnels.get(id) !== child) return;
            tunnels.delete(id); tunnelApiChecks.delete(id); item.status = 'disconnected'; delete item.local_forward_url; item.version += 1;
            void persist().catch(() => {});
          });
          if (passwordAuth) {
            try { localPort = await waitForPasswordTunnel(child); }
            catch (error) { stopTunnel(child); child.kill(); throw error; }
            if (exited) fail(503, 'SSH_TRANSPORT_CLOSED', SSH_PASSWORD_ERRORS.SSH_TRANSPORT_CLOSED);
          } else {
            const deadline = Date.now() + 8500; let listening = false;
            while (!exited && Date.now() < deadline && !listening) {
              listening = await new Promise(resolve => { const socket = net.connect({ host: '127.0.0.1', port: localPort }); const end = ok => { socket.destroy(); resolve(ok); }; socket.setTimeout(150); socket.once('connect', () => end(true)); socket.once('error', () => end(false)); socket.once('timeout', () => end(false)); });
              if (!listening) await new Promise(resolve => setTimeout(resolve, 100));
            }
            if (!listening || exited) { child.kill(); fail(503, 'SSH_CONNECT_FAILED', '密钥认证或严格主机校验失败；不会忽略主机指纹。'); }
          }
          tunnels.set(id, child); item.status = 'connected'; item.local_forward_url = `http://127.0.0.1:${localPort}`; item.version += 1;
          result = op(id, { connected: true, target_url: item.local_forward_url, authentication: passwordAuth ? 'ephemeral_password' : 'ssh_agent_or_existing_key', remote_tasks_cancelled: false });
        }
      }
      else { const target = validateTarget(`https://${item.host}:${item.port}`); await new V1ControlPlaneAdapter(target, { fetchImpl }).request({ path: '/api/v1/capabilities' }); item.status = 'connected'; item.version += 1; result = op(id, { connected: true, target_url: target }); }
    } else if (method === 'POST' && pathname === '/local/v1/credential-imports') fail(503, 'KEYCHAIN_IMPORT_UNAVAILABLE', '系统密钥库导入尚未实现，此版本不接收凭据明文');
    else if (method === 'POST' && pathname === '/local/v1/demo/actions') { if (config.mode !== 'mock') fail(409, 'DEMO_MODE_REQUIRED', '演示动作仅在 Mock 模式可用'); result = { status: 200, body: await mock.demo(body.action || body.scenario) }; }
    else fail(404, 'LOCAL_ROUTE_NOT_FOUND', '本机接口不存在');
    if (method !== 'GET') { Object.defineProperty(config.idempotency, key, { value:{ signature, result }, writable:true, enumerable:true, configurable:true }); await persist(); } return result;
  }
  const server = http.createServer(async (req, res) => {
    const requestId = randomUUID();
    try {
      const port = server.address()?.port, allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
      if (!allowedHosts.has(req.headers.host)) fail(403, 'HOST_REJECTED', '本机连接服务拒绝此 Host');
      const base = `http://${req.headers.host}`;
      if (req.headers.origin && req.headers.origin !== base) fail(403, 'ORIGIN_REJECTED', '本机连接服务仅接受同源请求');
      if (req.headers['sec-fetch-site'] === 'cross-site') fail(403, 'ORIGIN_REJECTED', '拒绝跨站访问本机连接服务');
      const url = new URL(req.url, base), pathname = decodeURIComponent(url.pathname);
      if (pathname.startsWith('/worker/')) fail(403, 'WORKER_PROTOCOL_PRIVATE', 'Worker 私有协议不向浏览器开放');
      if (pathname.startsWith('/local/v1/') || pathname.startsWith('/api/v1/')) {
        if (req.method === 'GET' && pathname === '/local/v1/session') { const existing = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith('mxpilot_session='))?.split('=')[1]; if (existing && sessions.has(existing)) return send(res, 200, { csrf_token: sessions.get(existing), settings: settings(), capabilities: caps() }); const sid = randomBytes(32).toString('hex'), csrf = randomBytes(32).toString('hex'); sessions.set(sid, csrf); return send(res, 200, { csrf_token: csrf, settings: settings(), capabilities: caps() }, { 'Set-Cookie': `mxpilot_session=${sid}; HttpOnly; SameSite=Strict; Path=/` }); }
        const sid = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith('mxpilot_session='))?.split('=')[1];
        if (!sid || !sessions.has(sid)) fail(401, 'SESSION_REQUIRED', '本机会话已失效，请重新连接');
        const write = !['GET', 'HEAD'].includes(req.method), key = req.headers['idempotency-key'];
        if (write && !same(req.headers['x-csrf-token'], sessions.get(sid))) fail(403, 'CSRF_REJECTED', '请求缺少有效 CSRF token');
        if (write && (typeof key !== 'string' || key.length < 8 || key.length > 200)) fail(400, 'IDEMPOTENCY_KEY_REQUIRED', '有副作用请求必须携带有效 Idempotency-Key');
        const body = write ? await readBody(req) : undefined;
        let sshPassword, gatewayKey, publisherToken;
        if (req.method === 'POST' && SSH_CONNECT_ROUTE.test(pathname) && record(body) && Object.hasOwn(body, 'password')) {
          sshPassword = body.password;
          delete body.password;
          if (typeof sshPassword !== 'string' || !sshPassword || Buffer.byteLength(sshPassword) > 4096 || sshPassword.includes('\0')) fail(422, 'SSH_PASSWORD_INVALID', '请输入有效 SSH 密码。');
          if (Object.keys(body).some(name => name !== 'expected_version')) fail(422, 'CONNECTION_INVALID', '密码认证请求只接受版本和密码字段。');
        }
        if (req.method === 'POST' && SSH_TOOLCHAIN_ROUTE.test(pathname) && record(body) && Object.hasOwn(body, 'api_key')) {
          gatewayKey = body.api_key;
          delete body.api_key;
          if (typeof gatewayKey !== 'string' || gatewayKey !== gatewayKey.trim() || !/^[\x21-\x7e]{8,2048}$/.test(gatewayKey)) fail(422, 'TOOLCHAIN_CREDENTIAL_INVALID', '请输入有效的网关 API 密钥，或留空复用远端凭据。');
        }
        if (req.method === 'POST' && pathname === '/local/v1/publisher/credential' && record(body) && Object.hasOwn(body,'token')) {
          publisherToken=body.token;
          delete body.token;
          if(typeof publisherToken!=='string')fail(422,'GITLINK_CREDENTIAL_INVALID','请输入有效的 Gitlink 访问令牌。');
        }
        if (body) noSecrets(body);
        if (pathname.startsWith('/local/v1/')) {
          const pending = localRequest({ method: req.method, pathname, body, key, sshPassword, gatewayKey, publisherToken });
          sshPassword = gatewayKey = publisherToken = undefined;
          const result = await pending;
          return send(res, result.status, result.body);
        }
        if (pathname === '/api/v1/events') {
          if (req.method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED', '事件流仅接受 GET');
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
          if (config.mode !== 'mock') { res.write(`event: stream.unavailable\ndata: ${JSON.stringify({ mode: config.mode, transport: 'polling' })}\n\n`); return res.end(); }
          const emit = e => { if (!res.destroyed) res.write(`id: ${e.event_id}\nevent: ${e.type || e.event_type || 'message'}\ndata: ${JSON.stringify(e)}\n\n`); };
          const buffered = [], emitted = new Set(); let live = false;
          const unsubscribe = mock.subscribe(event => { if (live) emit(event); else buffered.push(event); });
          const replay = await mock.eventsSince(req.headers['last-event-id'] || url.searchParams.get('cursor') || null);
          if (replay?.reset) res.write('event: stream.reset\ndata: {}\n\n');
          for (const event of (Array.isArray(replay) ? replay : replay?.items || replay?.events || [])) { emit(event); emitted.add(event.event_id); }
          for (const event of buffered) if (!emitted.has(event.event_id)) { emit(event); emitted.add(event.event_id); }
          live = true;
          res.write(': connected\n\n'); const interval = setInterval(() => res.write(': keepalive\n\n'), 20000); res.on('close', () => { clearInterval(interval); if (typeof unsubscribe === 'function') unsubscribe(); }); return;
        }
        if (activeTunnelMissing()) fail(503, 'CONTROL_PLANE_UNREACHABLE', '当前 SSH 隧道已关闭，请重新连接并验证控制面。');
        const adapter = config.mode === 'mock' ? mock : config.mode === 'legacy' ? new LegacyControlPlaneAdapter(config.target_url, { fetchImpl }) : new V1ControlPlaneAdapter(config.target_url, { fetchImpl });
        const result = await adapter.request({ method: req.method, path: pathname, query: url.searchParams, body, idempotencyKey: key }); return send(res, result.status || 200, result.body);
      }
      if (!['GET', 'HEAD'].includes(req.method)) fail(405, 'METHOD_NOT_ALLOWED', '只读静态资源');
      const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname)), rel = path.relative(root, file);
      if ((pathname !== '/' && !['/index.html', '/openapi.json'].includes(pathname) && !['/src/', '/docs/', '/preview/'].some(p => pathname.startsWith(p))) || rel.startsWith('..') || path.isAbsolute(rel)) fail(403, 'FILE_REJECTED', '禁止访问此文件');
      if (!(await stat(file)).isFile()) fail(404, 'NOT_FOUND', '文件不存在');
      const content = await readFile(file); res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'" }); res.end(req.method === 'HEAD' ? undefined : content);
    } catch (e) { if (!res.headersSent) send(res, e.status || (e.code === 'ENOENT' ? 404 : 500), { error: { code: e.code || 'BRIDGE_ERROR', message: e.status ? e.message : '本机服务处理失败', retryable: (e.status || 500) >= 500, details: e.details || {}, request_id: requestId } }); else res.end(); }
  });
  const closeTunnels = () => { for (const child of tunnels.values()) stopTunnel(child); tunnels.clear(); tunnelApiChecks.clear(); };
  server.on('close', () => { sshBatches.close(); closeTunnels(); publisher.close(); });
  return { server, settings, capabilities: caps, closeTunnels };
}
