import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DISCOVERY_AUDIT_FILE, importDiscoveryArchive, readDiscoveryArchive } from '../backend/discovery-archive.mjs';

const frozen = await readFile(new URL('../docs/source-audit-2026-11-17.json', import.meta.url));
async function fixture(t, mutate) {
  const root = await mkdtemp(path.join(tmpdir(), 'mxpilot-discovery-'));
  await mkdir(path.join(root, 'docs')); await mkdir(path.join(root, '.data'));
  const audit = JSON.parse(frozen); mutate?.(audit);
  await writeFile(path.join(root, DISCOVERY_AUDIT_FILE), mutate ? JSON.stringify(audit) : frozen);
  await writeFile(path.join(root, '.data', 'mock-state.json'), '{"kept":"unchanged"}');
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('imports all 74 original IDs and evidence without changing Mock or inventing absent commit values', async t => {
  const root = await fixture(t);
  const result = await importDiscoveryArchive({ root, now: '2026-11-18T05:00:00Z' });
  const original = JSON.parse(frozen);
  assert.equal(result.changed, true); assert.equal(result.candidate_count, 74);
  assert.deepEqual(result.items, original.candidates);
  assert.equal(result.summary.repositories, 59); assert.equal(result.summary.papers, 15);
  assert.equal(result.summary.reachable, 73); assert.equal(result.summary.timeout, 1);
  assert.equal(result.summary.missing_commit, 63);
  assert.equal(result.source.sha256, 'sha256:' + createHash('sha256').update(frozen).digest('hex'));
  assert.equal(result.execution_authorized, false); assert.equal(result.demo, false); assert.equal(result.read_only, true);
  assert.equal(await readFile(path.join(root, '.data', 'mock-state.json'), 'utf8'), '{"kept":"unchanged"}');
  assert.deepEqual(await readDiscoveryArchive({ root }), Object.fromEntries(Object.entries(result).filter(([key]) => key !== 'changed')));
});

test('identical import is idempotent and changed inputs retain the previous archive revision', async t => {
  const root = await fixture(t), first = await importDiscoveryArchive({ root, now: '2026-11-18T05:00:00Z' });
  const before = await readFile(path.join(root, '.data', 'discovery-archive.json'), 'utf8');
  const second = await importDiscoveryArchive({ root, now: '2026-11-18T06:00:00Z' });
  assert.equal(second.changed, false); assert.equal(second.imported_at, first.imported_at);
  assert.equal(await readFile(path.join(root, '.data', 'discovery-archive.json'), 'utf8'), before);
  const updated = JSON.parse(frozen); updated.candidates[0].title += ' (updated)';
  await writeFile(path.join(root, DISCOVERY_AUDIT_FILE), JSON.stringify(updated));
  const third = await importDiscoveryArchive({ root, now: '2026-11-18T07:00:00Z' });
  assert.equal(third.changed, true); assert.notEqual(third.archive_id, first.archive_id);
  assert.equal((await readdir(path.join(root, '.data', 'discovery-archives'))).length, 2);
  assert.equal(JSON.parse(await readFile(path.join(root, '.data', 'discovery-archives', first.archive_id.slice(7) + '.json'), 'utf8')).items[0].title, first.items[0].title);
  await writeFile(path.join(root, DISCOVERY_AUDIT_FILE), frozen);
  const restored = await importDiscoveryArchive({ root, now: '2026-11-18T08:00:00Z' });
  assert.equal(restored.changed, true); assert.equal(restored.archive_id, first.archive_id);
  assert.equal(restored.imported_at, first.imported_at);
  assert.equal(await readFile(path.join(root, '.data', 'discovery-archive.json'), 'utf8'), before);
  assert.equal((await readdir(path.join(root, '.data', 'discovery-archives'))).length, 2);
});

test('absent archive is explicitly unavailable while corrupt JSON or evidence fails closed', async t => {
  const root = await fixture(t);
  const missing = await readDiscoveryArchive({ root });
  assert.equal(missing.available, false); assert.equal(missing.candidate_count, 0); assert.equal(missing.execution_authorized, false);
  await writeFile(path.join(root, '.data', 'discovery-archive.json'), '{broken');
  await assert.rejects(readDiscoveryArchive({ root }), { code: 'DISCOVERY_ARCHIVE_INVALID' });
  await assert.rejects(importDiscoveryArchive({ root }), { code: 'DISCOVERY_ARCHIVE_INVALID' });
  assert.equal(await readFile(path.join(root, '.data', 'discovery-archive.json'), 'utf8'), '{broken');
});

test('malformed lists, duplicated IDs, credential-bearing URLs, bad dates, and invalid commit values do not replace the archive', async t => {
  const changes = [
    a => { a.candidates = {}; },
    a => { a.candidates[1].id = a.candidates[0].id; },
    a => { a.candidates[0].url = 'https://user:secret@github.com/a/b'; },
    a => { a.candidates[0].source_check.final_url = 'https://github.com/a/b?token=secret'; },
    a => { a.candidates[0].observed_at = 'yesterday'; },
    a => { a.candidates[0].observed_at = '2026-02-31T01:33:35.651951+00:00'; },
    a => { a.candidates[0].commit = 'main'; },
    a => { a.summary.candidate_count--; }
  ];
  for (const mutate of changes) {
    const root = await fixture(t); await importDiscoveryArchive({ root });
    const before = await readFile(path.join(root, '.data', 'discovery-archive.json'), 'utf8');
    const audit = JSON.parse(frozen); mutate(audit);
    await writeFile(path.join(root, DISCOVERY_AUDIT_FILE), JSON.stringify(audit));
    await assert.rejects(importDiscoveryArchive({ root }), { code: 'DISCOVERY_ARCHIVE_INVALID' });
    assert.equal(await readFile(path.join(root, '.data', 'discovery-archive.json'), 'utf8'), before);
  }
});

test('archive output uses a fixed whitelist and detects edited candidate bytes', async t => {
  const root = await fixture(t, a => { a.secret = 'not-exported'; a.source.token = 'not-exported'; a.candidates[0].password = 'not-exported'; a.candidates[0].origins[0].token = 'not-exported'; a.candidates[0].source_check.secret = 'not-exported'; });
  await importDiscoveryArchive({ root });
  assert.doesNotMatch(JSON.stringify(await readDiscoveryArchive({ root })), /not-exported|"(?:password|token|secret)":/);
  const file = path.join(root, '.data', 'discovery-archive.json'), value = JSON.parse(await readFile(file, 'utf8'));
  value.items[0].title = 'tampered'; await writeFile(file, JSON.stringify(value));
  await assert.rejects(readDiscoveryArchive({ root }), { code: 'DISCOVERY_ARCHIVE_INVALID' });
});
