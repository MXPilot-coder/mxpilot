import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createBridge } from '../backend/bridge.mjs';
import { findSshPasswordClient, spawnSshPasswordTunnel } from '../backend/ssh-transport.mjs';

// All SSH traffic stays on loopback. The fixture key is generated for this process.
const serverFixture = String.raw`
import io, json, logging, socket, sys, threading, time
import paramiko
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

logging.disable(logging.CRITICAL)
if sys.argv[2] == 'ssh-ed25519':
    private = Ed25519PrivateKey.generate().private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.OpenSSH, serialization.NoEncryption()
    )
    key = paramiko.Ed25519Key.from_private_key(io.StringIO(private.decode('ascii')))
else:
    key = paramiko.RSAKey.generate(2048)
target_port = int(sys.argv[1])
allowed_forwards = set()

class Server(paramiko.ServerInterface):
    def check_auth_password(self, username, password):
        print('AUTH_ATTEMPT', flush=True)
        return paramiko.AUTH_SUCCESSFUL if username == 'test-user' and password == 'fixture-password' else paramiko.AUTH_FAILED

    def get_allowed_auths(self, username):
        return 'password'

    def check_channel_direct_tcpip_request(self, chanid, origin, destination):
        if destination != ('127.0.0.1', target_port):
            return paramiko.OPEN_FAILED_ADMINISTRATIVELY_PROHIBITED
        allowed_forwards.add(chanid)
        return paramiko.OPEN_SUCCEEDED

    def check_channel_request(self, kind, chanid):
        return paramiko.OPEN_SUCCEEDED if kind == 'session' else paramiko.OPEN_FAILED_ADMINISTRATIVELY_PROHIBITED

    def check_channel_exec_request(self, channel, command):
        if b'Run the MXPilot toolchain setup' in command:
            assert b'fixture-gateway-key' not in command
            def setup_reply():
                channel.settimeout(3)
                data = bytearray()
                while chunk := channel.recv(4096):
                    data.extend(chunk)
                body = json.loads(data)
                has_key = body.get('api_key') == 'fixture-gateway-key'
                result = {'provider': body['provider'], 'model': body['model'], 'version': '0.167.2',
                          'installed': True, 'configured': has_key, 'model_verified': has_key}
                if not has_key:
                    result['code'] = 'TOOLCHAIN_CREDENTIAL_REQUIRED'
                channel.sendall(json.dumps(result).encode() + b'\n')
                channel.send_exit_status(0)
                channel.close()
            threading.Thread(target=setup_reply, daemon=True).start()
            return True
        if b'timeout 4s mx-smi' not in command or b'.local/share/mxpilot/codex/codex' not in command or b'--version' not in command:
            return False
        def reply():
            time.sleep(0.05)
            channel.sendall(b'__MXPILOT_GPU_BEGIN__\n| Kernel Mode Driver Version: 3.8.30 |\n| MACA Version: 3.3.0.15 |\n| 0 MetaX C500 | 0 Off | 0000:0e:00.0 | 0% Disabled |\n| 58W / 350W | 34C P0 | 826/65536 MiB | Available |\n__MXPILOT_GPU_END__\n__MXPILOT_CODEX_MISSING__\n__MXPILOT_OBSERVATION_END__\n')
            channel.send_exit_status(0)
            channel.close()
        threading.Thread(target=reply, daemon=True).start()
        return True

with socket.socket() as listener:
    listener.bind(('127.0.0.1', 0))
    listener.listen(1)
    listener.settimeout(12)
    print(json.dumps({'hostKey': f'{key.get_name()} {key.get_base64()}', 'port': listener.getsockname()[1]}), flush=True)
    conn, _ = listener.accept()
    with conn, paramiko.Transport(conn) as transport:
        transport.add_server_key(key)
        transport.start_server(server=Server())
        while transport.is_active():
            channel = transport.accept(0.2)
            if channel is None:
                continue
            if channel.get_id() not in allowed_forwards:
                continue
            with channel, socket.create_connection(('127.0.0.1', target_port), timeout=3) as service:
                channel.settimeout(3)
                request = bytearray()
                while not request.endswith(b'\r\n\r\n'):
                    data = channel.recv(4096)
                    if not data:
                        break
                    request.extend(data)
                service.sendall(request)
                while data := service.recv(4096):
                    channel.sendall(data)
`;

const pythonClient = await findSshPasswordClient();
const options = { skip: !pythonClient && 'Python 3.11+ with Paramiko is unavailable', timeout: 20000 };

function observe(t, child) {
  const lines = [];
  let stderr = '';
  const stdout = createInterface({ input: child.stdout });
  stdout.on('line', line => lines.push(line));
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', value => { stderr += value; });
  const closed = once(child, 'close');
  t.after(async () => { child.stdin?.destroy(); child.kill(); await closed.catch(() => {}); });
  return { stdout, lines, closed, error: () => stderr.trim() };
}

async function startServer(t, targetPort = 0, hostAlgorithm = 'ssh-ed25519') {
  const child = spawn(pythonClient.command, [...pythonClient.args, '-E', '-P', '-B', '-c', serverFixture, String(targetPort), hostAlgorithm], {
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  });
  const observed = observe(t, child);
  const firstLine = await Promise.race([
    once(observed.stdout, 'line').then(([line]) => line),
    observed.closed.then(([code]) => { throw new Error(`SSH fixture closed before listening (${code})`); })
  ]);
  return { ...JSON.parse(firstLine), ...observed };
}

function startTunnel(t, server, overrides = {}) {
  const password = overrides.password || 'fixture-password';
  const child = spawnSshPasswordTunnel(pythonClient, {
    host: '127.0.0.1', port: server.port, username: 'test-user', hostKey: server.hostKey, targetPort: 1,
    ...overrides, password
  });
  assert.ok(child.spawnargs.every(arg => !arg.includes(password)));
  return { child, ...observe(t, child) };
}

test('password tunnel authenticates with the pinned host and forwards real HTTP over SSH', options, async t => {
  const service = createServer((req, res) => {
    assert.equal(req.url, '/health');
    res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
    res.end(JSON.stringify({ ok: true, source: 'through-ssh' }));
  });
  service.listen(0, '127.0.0.1');
  await once(service, 'listening');
  t.after(() => { service.closeAllConnections(); return new Promise(resolve => service.close(resolve)); });

  const server = await startServer(t, service.address().port);
  const tunnel = startTunnel(t, server, { targetPort: service.address().port });
  const output = await Promise.race([
    once(tunnel.stdout, 'line').then(([line]) => line),
    tunnel.closed.then(([code]) => { throw new Error(`SSH tunnel closed before listening (${code}): ${tunnel.error()}`); })
  ]);
  assert.match(output, /^SSH_READY [1-9][0-9]{0,4}$/);
  const port = Number(output.split(' ')[1]);
  const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, source: 'through-ssh' });
  assert.ok(server.lines.includes('AUTH_ATTEMPT'));

  tunnel.child.stdin.end();
  assert.deepEqual(await tunnel.closed, [0, null]);
  assert.equal(tunnel.error(), '');
  await assert.rejects(fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) }));
});

test('password tunnel rejects a changed host key before sending a password', options, async t => {
  const server = await startServer(t);
  const [algorithm, key] = server.hostKey.split(' ');
  const changed = Buffer.from(key, 'base64');
  changed[changed.length - 1] ^= 1;
  const tunnel = startTunnel(t, server, { hostKey: `${algorithm} ${changed.toString('base64')}` });
  assert.deepEqual(await tunnel.closed, [1, null]);
  assert.equal(tunnel.error(), 'SSH_HOST_KEY_CHANGED');
  assert.deepEqual(tunnel.lines, []);
  await server.closed;
  assert.ok(!server.lines.includes('AUTH_ATTEMPT'));
});

test('password tunnel reports rejected authentication without emitting the password', options, async t => {
  const server = await startServer(t, 0, 'ssh-rsa');
  const tunnel = startTunnel(t, server, { password: 'wrong-fixture-password' });
  assert.deepEqual(await tunnel.closed, [1, null]);
  assert.equal(tunnel.error(), 'SSH_AUTH_FAILED');
  assert.deepEqual(tunnel.lines, []);
  await server.closed;
  assert.ok(server.lines.includes('AUTH_ATTEMPT'));
});

test('Bridge keeps SSH credentials out of saved state and activates only a verified API', options, async t => {
  let healthy = false;
  const service = createServer((req, res) => {
    const legacy = req.url === '/api/health';
    res.writeHead(legacy ? healthy ? 200 : 503 : 404, { 'Content-Type': 'application/json', Connection: 'close' });
    res.end(JSON.stringify({ ok: legacy && healthy }));
  });
  service.listen(0, '127.0.0.1');
  await once(service, 'listening');
  t.after(() => { service.closeAllConnections(); return new Promise(resolve => service.close(resolve)); });
  const ssh = await startServer(t, service.address().port);
  const dataDir = await mkdtemp(path.join(tmpdir(), 'mxpilot-ssh-bridge-'));
  const configFile = path.join(dataDir, 'bridge-config.json');
  const pinnedId = 'pinned-loopback-ssh';
  const observedFingerprint = 'SHA256:' + createHash('sha256').update(Buffer.from(ssh.hostKey.split(' ')[1], 'base64')).digest('base64').replace(/=+$/, '');
  await writeFile(configFile, JSON.stringify({ mode: 'legacy', target_url: 'http://127.0.0.1:1', connections: [{
    id: pinnedId, version: 1, transport: 'ssh', host: '127.0.0.1', port: ssh.port, username: 'test-user',
    control_plane_target: `127.0.0.1:${service.address().port}`, status: 'probed', trust_status: 'unverified',
    observed_key: ssh.hostKey, observed_fingerprint: observedFingerprint
  }] }));
  const bridge = await createBridge({ root: path.resolve('.'), dataDir });
  if (bridge.capabilities().ssh_password !== 'supported') { await rm(dataDir, { recursive: true, force: true }); t.skip('OpenSSH client unavailable'); return; }
  bridge.server.listen(0, '127.0.0.1');
  await once(bridge.server, 'listening');
  t.after(async () => {
    bridge.server.closeAllConnections();
    await new Promise(resolve => bridge.server.close(resolve));
    await rm(dataDir, { recursive: true, force: true, maxRetries: 3 });
  });
  const base = `http://127.0.0.1:${bridge.server.address().port}`;
  const session = await fetch(base + '/local/v1/session');
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const { csrf_token: csrf } = await session.json();
  const call = (method, endpoint, body, key = crypto.randomUUID()) => fetch(base + '/local/v1' + endpoint, {
    method, headers: { Cookie: cookie, Origin: base, 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': key },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const bad = await call('POST', '/connections', { transport: 'ssh', ssh_command: 'ssh test-user@127.0.0.1 -o ProxyCommand=other' });
  assert.equal(bad.status, 422);
  const create = await call('POST', '/connections', {
    transport: 'ssh', ssh_command: `ssh test-user@127.0.0.1 -p ${ssh.port}`, control_plane_target: `127.0.0.1:${service.address().port}`
  });
  assert.equal(create.status, 201);
  const item = await create.json();
  assert.equal(item.port, ssh.port);
  assert.equal(item.username, 'test-user');
  const refused = await call('POST', `/connections/${item.id}/connect`, { expected_version: 1, password: 'fixture-password' });
  assert.equal((await refused.json()).error.code, 'HOST_KEY_UNVERIFIED');
  const trusted = await call('POST', `/connections/${pinnedId}/trust`, {
    expected_version: 1, observed_fingerprint: observedFingerprint, verification_note: 'Verified fixture fingerprint'
  });
  assert.equal(trusted.status, 200);
  const connectPath = `/connections/${pinnedId}/connect`;
  const key = crypto.randomUUID();
  const accepted = await call('POST', connectPath, { expected_version: 2, password: 'fixture-password' }, key);
  assert.equal(accepted.status, 202, await accepted.clone().text());
  const operation = await accepted.json();
  const connection = (await (await call('GET', `/operations/${operation.operation_id}`)).json()).result;
  assert.equal(connection.authentication, 'ephemeral_password');
  assert.ok(connection.connected);
  const checkPath = `/connections/${pinnedId}/check-api`;
  const firstCheck = await (await call('POST', checkPath, {})).json();
  assert.equal(firstCheck.connected, true);
  assert.equal(firstCheck.control_plane.status, 'unreachable');
  assert.match(firstCheck.control_plane.message, /HTTP 503/);
  assert.equal(firstCheck.can_setup_toolchain, true);
  const installPath = '/connections/' + pinnedId + '/toolchain';
  const profile = { provider: 'codex', base_url: 'https://unit.test/v1', model: 'test-model', expected_version: 3 };
  const installKey = crypto.randomUUID();
  const install = await call('POST', installPath, { ...profile, api_key: 'fixture-gateway-key' }, installKey);
  assert.equal(install.status, 202, await install.clone().text());
  const submitted = await install.json();
  const setupReplay = await call('POST', installPath, { ...profile, api_key: 'fixture-gateway-key' }, installKey);
  assert.deepEqual(await setupReplay.json(), submitted);
  let receipt;
  for (let attempt = 0; attempt < 25; attempt += 1) {
    receipt = await (await call('GET', '/operations/' + submitted.operation_id)).json();
    if (['succeeded', 'failed'].includes(receipt.status)) break;
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  assert.equal(receipt.status, 'succeeded', JSON.stringify(receipt));
  assert.equal(receipt.result.model_verified, true);
  const updated = await (await call('GET', '/connections')).json();
  assert.deepEqual(updated.items.find(item => item.id === pinnedId).toolchain_operations.codex, receipt);
  const lastConnection = updated.items.find(item => item.id === pinnedId).last_ssh_connection;
  assert.equal(lastConnection.authentication, 'ephemeral_password');
  assert.ok(Number.isFinite(Date.parse(lastConnection.connected_at)));
  assert.doesNotMatch(await readFile(configFile, 'utf8'), /fixture-gateway-key/);
  const observed = await call('POST', `/connections/${pinnedId}/observe`, {});
  assert.equal(observed.status, 200, await observed.clone().text());
  const snapshot = (await observed.json()).observation;
  assert.equal(snapshot.memory_total_mib, 65536);
  assert.equal(snapshot.memory_used_mib, 826);
  assert.equal(snapshot.codex_installed, false);
  assert.equal(snapshot.source, 'ssh_mx_smi');
  assert.ok(!Object.hasOwn(snapshot, 'available_memory_gib'));
  const activatePath = `/connections/${pinnedId}/activate`;
  const rejected = await call('POST', activatePath, { mode: 'legacy', expected_version: 1 });
  assert.equal((await rejected.json()).error.code, 'SSH_CONTROL_PLANE_UNAVAILABLE');
  assert.equal(bridge.settings().target_url, 'http://127.0.0.1:1');
  healthy = true;
  const ready = await (await call('POST', checkPath, {})).json();
  assert.equal(ready.control_plane.status, 'ready');
  assert.equal(ready.control_plane.mode, 'legacy');
  const activated = await call('POST', activatePath, { mode: 'legacy', expected_version: 1 });
  assert.equal(activated.status, 200);
  assert.equal(bridge.settings().target_url, connection.target_url);
  const active = await (await call('GET', '/control-plane/status')).json();
  assert.equal(active.status, 'ready');
  assert.equal(active.target_url, connection.target_url);
  assert.doesNotMatch(await readFile(configFile, 'utf8'), /fixture-password/);
  const disconnected = await call('POST', `/connections/${pinnedId}/disconnect`, { expected_version: 3 });
  assert.equal(disconnected.status, 202);
  const stored = (await (await call('GET', '/connections')).json()).items.find(item=>item.id===pinnedId);
  assert.equal(stored.connected,false);
  assert.deepEqual(stored.last_ssh_connection,lastConnection);
  const healthAfterClose = await fetch(base + '/api/v1/health', { headers: { Cookie: cookie } });
  assert.equal((await healthAfterClose.json()).error.code, 'CONTROL_PLANE_UNREACHABLE');
  const replay = await call('POST', connectPath, { expected_version: 2, password: 'fixture-password' }, key);
  assert.equal((await replay.json()).error.code, 'SSH_TUNNEL_CLOSED');
  const changed = await call('POST', `/connections/${pinnedId}/target`, { expected_version: 4, control_plane_target: '127.0.0.1:9000' });
  assert.equal(changed.status, 200);
  assert.equal((await changed.json()).control_plane_target, '127.0.0.1:9000');
});
