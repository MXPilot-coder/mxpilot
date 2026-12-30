import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { createBridge } from '../backend/bridge.mjs';

// A public literal IP avoids DNS in these HTTP boundary tests. All retrieval is injected.
const source = { url: 'https://93.184.216.34/paper', title: 'User supplied title' };
async function fixture(t, dataDir) {
  const owned = !dataDir;
  dataDir ||= await mkdtemp(path.join(os.tmpdir(), 'mxpilot-source-http-'));
  let metadataRequests = 0;
  const bridge = await createBridge({ root: path.resolve('.'), dataDir, fetchImpl: async url => {
    assert.equal(url, source.url, 'source import must never contact the remote control plane');
    metadataRequests++;
    return new Response('<meta name="citation_title" content="Retrieved paper title"><meta name="citation_author" content="Paper Author">', { headers: { 'content-type': 'text/html' } });
  } });
  bridge.server.listen(0, '127.0.0.1');
  await once(bridge.server, 'listening');
  const url = `http://127.0.0.1:${bridge.server.address().port}`;
  let stopped = false;
  const close = async () => {
    if (stopped) return;
    stopped = true;
    bridge.server.closeAllConnections();
    await new Promise(resolve => bridge.server.close(resolve));
  };
  t.after(async () => { await close(); if (owned) await rm(dataDir, { recursive: true, force: true }); });
  const sessionResponse = await fetch(url + '/local/v1/session');
  const cookie = sessionResponse.headers.get('set-cookie').split(';')[0];
  const session = await sessionResponse.json();
  const call = (method, route, body, headers = {}) => fetch(url + '/local/v1/source-library' + route, {
    method,
    headers: { Cookie: cookie, Origin: url, 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrf_token, 'Idempotency-Key': 'source-http-request', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return { url, call, dataDir, bridge, close, requests: () => metadataRequests };
}

test('来源库沿用会话、Origin、CSRF 和幂等边界，拒绝请求不发起检索', async t => {
  const f = await fixture(t);
  assert.equal((await fetch(f.url + '/local/v1/source-library')).status, 401);
  assert.equal((await f.call('GET', '', undefined, { Origin: 'https://evil.example' })).status, 403);
  for (const route of ['/preview', '/import']) {
    assert.equal((await f.call('POST', route, source, { 'X-CSRF-Token': 'wrong' })).status, 403);
    assert.equal((await f.call('POST', route, source, { 'Idempotency-Key': '' })).status, 400);
    assert.equal((await f.call('POST', route, { ...source, password: 'test-secret' })).status, 422);
  }
  assert.equal(f.requests(), 0);
  assert.deepEqual((await (await f.call('GET', '')).json()).items, []);
});

test('离线 Legacy 可独立预览和导入，重复导入不覆盖元数据或旧档案', async t => {
  const f = await fixture(t);
  assert.equal(f.bridge.settings().mode, 'legacy');
  const protectedFiles = new Map([
    ['bridge-config.json', '{"version":7,"mode":"legacy","target_url":"http://127.0.0.1:1"}'],
    ['discovery-archive.json', '{"preserved_archive":74}'],
    ['mock-state.json', '{"historical_records":"preserved"}'],
    ['publisher-state.json', '{"historical_publications":"preserved"}']
  ]);
  for (const [name, content] of protectedFiles) await writeFile(path.join(f.dataDir, name), content);
  const preview = await f.call('POST', '/preview', source);
  assert.equal(preview.status, 200);
  assert.equal((await preview.json()).execution_authorized, false);
  assert.deepEqual((await (await f.call('GET', '')).json()).items, []);
  const response = await f.call('POST', '/import', source);
  assert.equal(response.status, 201);
  const imported = await response.json();
  assert.equal(imported.item.title, 'Retrieved paper title');
  assert.equal(imported.item.user_title, source.title);
  assert.equal(imported.item.ingestion, 'metadata_only');
  assert.equal(imported.item.execution_authorized, false);
  assert.equal(imported.item.demo, false);
  const replay = await f.call('POST', '/import', source);
  const replayBody = await replay.json();
  assert.deepEqual(replayBody.item, imported.item);
  assert.equal(replayBody.duplicate, true);
  assert.equal(replayBody.created, false);
  assert.equal(f.requests(), 2, 'preview and initial import only');
  const duplicate = await f.call('POST', '/import', { ...source, title: 'Replacement title' }, { 'Idempotency-Key': 'different-source-key' });
  assert.equal(duplicate.status, 200);
  const duplicateBody = await duplicate.json();
  assert.equal(duplicateBody.duplicate, true);
  assert.equal(duplicateBody.item.user_title, source.title);
  assert.equal(f.requests(), 2);
  assert.equal((await f.call('POST', '/import', { url: 'https://93.184.216.34/other' })).status, 409);
  const listing = await (await f.call('GET', '')).json();
  assert.equal(listing.items.length, 1);
  assert.equal(listing.execution_authorized, false);
  for (const [name, content] of protectedFiles) assert.equal(await readFile(path.join(f.dataDir, name), 'utf8'), content);
});

test('来源库重新打开后保留记录，损坏文件拒绝覆盖', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'mxpilot-source-reopen-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const first = await fixture(t, dataDir);
  assert.equal((await first.call('POST', '/import', source)).status, 201);
  const item = (await (await first.call('GET', '')).json()).items[0];
  await first.close();
  const second = await fixture(t, dataDir);
  assert.deepEqual((await (await second.call('GET', '')).json()).items, [item]);
  assert.equal(second.requests(), 0);
  await writeFile(path.join(dataDir, 'source-library.json'), '{partial-file');
  assert.equal((await second.call('GET', '')).status, 503);
  assert.equal((await second.call('POST', '/import', source)).status, 503);
  assert.equal(await readFile(path.join(dataDir, 'source-library.json'), 'utf8'), '{partial-file');
  await second.close();
});
