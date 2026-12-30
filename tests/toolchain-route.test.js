import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createBridge } from '../backend/bridge.mjs';

test('toolchain route requires session, CSRF, valid inputs and an active SSH connection', async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'mxpilot-toolchain-'));
  const configFile = path.join(dataDir, 'bridge-config.json');
  const config = {
    version: 1,
    mode: 'legacy',
    target_url: '',
    connections: [{
      id: 'offline-node',
      version: 3,
      label: 'Offline fixture',
      transport: 'ssh',
      host: 'example.com',
      port: 22,
      username: 'fixture',
      status: 'connected',
      trust_status: 'trusted',
    }],
  };
  await writeFile(configFile, JSON.stringify(config));
  const bridge = await createBridge({
    root: path.resolve('.'),
    dataDir,
    fetchImpl: () => assert.fail('Toolchain setup must not contact the control plane'),
  });
  bridge.server.listen(0, '127.0.0.1');
  await once(bridge.server, 'listening');
  t.after(async () => {
    bridge.server.closeAllConnections();
    await new Promise(resolve => bridge.server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  const origin = 'http://127.0.0.1:' + bridge.server.address().port;
  const session = await fetch(origin + '/local/v1/session');
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const { csrf_token: csrf } = await session.json();
  const connection = '/local/v1/connections/offline-node';
  const setup = { provider: 'codex', base_url: 'https://models.example/v1', model: 'fixture-model', api_key: 'fixture-secret-value' };
  let requestCount = 0;
  const setupRequest = (body, headers = {}) => fetch(origin + connection + '/toolchain', {
    method: 'POST',
    headers: {
      Cookie: cookie,
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrf,
      'Idempotency-Key': 'toolchain-request-' + (++requestCount),
      ...headers,
    },
    body: JSON.stringify(body),
  });
  assert.equal((await setupRequest(setup, { Cookie: '' })).status, 401);
  assert.equal((await setupRequest(setup, { 'X-CSRF-Token': 'invalid' })).status, 403);
  assert.equal((await setupRequest(setup, { 'Idempotency-Key': '' })).status, 400);

  for (const invalid of [
    { provider: 'arbitrary' },
    { base_url: 'http://models.example/v1' },
    { base_url: 'https://user:password@models.example/v1' },
    { base_url: 'https://models.example/v1?key=embedded' },
    { model: 'invalid\nmodel' },
    { api_key: 'abc 1234' },
    { api_key: 'a'.repeat(2049) },
    { expected_version: -1 },
    { command: 'arbitrary command' },
  ]) {
    const rejected = await setupRequest({ ...setup, ...invalid });
    assert.equal(rejected.status, 422);
    assert.doesNotMatch(await rejected.text(), /fixture-secret-value|user:password|key=embedded/);
  }

  const stale = await setupRequest({ ...setup, expected_version: 2 });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).error.code, 'VERSION_CONFLICT');
  const disconnected = await setupRequest({ ...setup, expected_version: 3 });
  assert.equal(disconnected.status, 409);
  const offlineError = await disconnected.json();
  assert.equal(offlineError.error.code, 'SSH_TOOLCHAIN_UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(offlineError), /fixture-secret-value/);
  const disk = await readFile(configFile, 'utf8');
  assert.doesNotMatch(disk, /fixture-secret-value/);
  assert.deepEqual(JSON.parse(disk).operations ?? {}, {});
});
