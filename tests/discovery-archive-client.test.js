import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { loadDiscoveryArchive, ApiError } from '../src/api.js';

const oldBridge = { async localGet() { throw new ApiError(404, { code: 'LOCAL_ROUTE_NOT_FOUND' }); } };
const audit = JSON.parse(await readFile('docs/source-audit-2026-11-17.json', 'utf8'));
function snapshot() {
  const payload = { schema_version: 1, available: true, read_only: true, execution_authorized: false, demo: false, candidate_count: audit.candidates.length, items: audit.candidates };
  return { ...payload, content_sha256: 'sha256:' + createHash('sha256').update(JSON.stringify(payload)).digest('hex') };
}

test('older running Bridge can show all saved candidates through the verified static archive', async () => {
  let requested;
  const value = await loadDiscoveryArchive(oldBridge, { fetchImpl: async (url, options) => { requested = { url, options }; return Response.json(snapshot()); } });
  assert.equal(value.items.length, 74); assert.deepEqual(value.items, audit.candidates);
  assert.equal(requested.url, '/docs/discovery-archive.snapshot.json');
  assert.equal(requested.options.credentials, 'same-origin'); assert.equal(requested.options.redirect, 'error');
});

test('compatible Bridges use the session API, and failures never silently fall back to stale files', async () => {
  let fallbackCalls = 0;
  const fetchImpl = async () => { fallbackCalls++; return Response.json(snapshot()); };
  const apiValue = { available: false, items: [] };
  assert.equal(await loadDiscoveryArchive({ async localGet() { return apiValue; } }, { fetchImpl }), apiValue);
  for (const [status, code] of [[401, 'SESSION_REQUIRED'], [403, 'ORIGIN_REJECTED'], [503, 'DISCOVERY_ARCHIVE_INVALID'], [404, 'OTHER_ROUTE']]) {
    const original = new ApiError(status, { code });
    await assert.rejects(loadDiscoveryArchive({ async localGet() { throw original; } }, { fetchImpl }), error => error === original);
  }
  assert.equal(fallbackCalls, 0);
});

test('modified or missing compatibility snapshots cannot appear as empty or verified discovery', async () => {
  const edited = snapshot(); edited.items = structuredClone(edited.items); edited.items[0].title = 'changed';
  for (const fetchImpl of [async () => Response.json(edited), async () => new Response('missing', { status: 404 }), async () => Response.json({ available: false, items: [] })]) {
    await assert.rejects(loadDiscoveryArchive(oldBridge, { fetchImpl }), error => error.code === 'DISCOVERY_ARCHIVE_INVALID');
  }
});
