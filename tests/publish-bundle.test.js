import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, symlink, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { manifestDigest, validateBundle, writeValidatedBundle } from '../backend/publish-bundle.mjs';

const commit = '0123456789abcdef0123456789abcdef01234567';
const source = { repository_url: 'https://github.com/example/project', commit, license: 'Apache-2.0' };
const file = (content = 'diff --git a/kernel.cu b/kernel.cu\n', extra = {}) => ({ path: 'patch.diff', kind: 'source_diff', content, sha256: createHash('sha256').update(content).digest('hex'), size_bytes: Buffer.byteLength(content), ...extra });
const manifest = (files = [file()], extra = {}) => ({ schema_version: 1, run_id: 'run-real-1', source, evidence: { status: 'measured', outcome: 'partial' }, files, ...extra });

test('publisher validates an explicit digest-bound bundle and writes a reviewable directory', async () => {
  const bundle = await validateBundle(manifest());
  assert.match(bundle.manifest_sha256, /^[a-f0-9]{64}$/);
  assert.equal(bundle.total_bytes, file().size_bytes);
  const destination = await mkdtemp(path.join(os.tmpdir(), 'mxpilot-publisher-'));
  try {
    const written = await writeValidatedBundle(bundle, destination);
    assert.equal(written.files, 3);
    assert.match(await readFile(path.join(destination, 'MXPILOT_PUBLICATION.md'), 'utf8'), /Evidence status: measured/);
    assert.match(await readFile(path.join(destination, 'mxpilot-manifest.json'), 'utf8'), new RegExp(bundle.manifest_sha256));
  } finally { await rm(destination, { recursive: true, force: true }); }
});

test('publisher rejects altered files, wrong manifest digest and duplicate paths', async () => {
  const original = manifest();
  await assert.rejects(validateBundle({ ...original, files: [{ ...original.files[0], content: 'altered' }] }), e => e.code === 'BUNDLE_DIGEST_MISMATCH');
  const digest = manifestDigest(original, original.files);
  await assert.rejects(validateBundle({ ...original, manifest_sha256: '0'.repeat(64) }), e => e.code === 'BUNDLE_MANIFEST_DIGEST_MISMATCH');
  await assert.rejects(validateBundle({ ...original, manifest_sha256: digest, files: [original.files[0], original.files[0]] }), e => e.code === 'BUNDLE_DUPLICATE_PATH');
});

test('publisher rejects unsafe paths, symlinks, blocked payloads and secrets', async () => {
  for (const unsafe of ['../secret.txt', '/absolute.txt', 'C:/secret.txt', '.env', '.git/config', 'model.safetensors']) {
    const bad = file('safe'); bad.path = unsafe;
    await assert.rejects(validateBundle(manifest([bad])), e => ['BUNDLE_PATH_INVALID', 'BUNDLE_PATH_BLOCKED', 'BUNDLE_FILE_TYPE_BLOCKED'].includes(e.code));
  }
  await assert.rejects(validateBundle(manifest([file('api_key="1234567890123456"')])), e => e.code === 'BUNDLE_SECRET_DETECTED');
  const root = await mkdtemp(path.join(os.tmpdir(), 'mxpilot-artifacts-'));
  try {
    await writeFile(path.join(root, 'real.txt'), 'safe');
    await mkdir(path.join(root, 'real'));
    await writeFile(path.join(root, 'real', 'report.txt'), 'safe');
    await symlink(path.join(root, 'real'), path.join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
    const link = file('safe'); link.path = 'docs/report.md'; link.kind = 'report'; link.sourcePath = 'link/report.txt'; delete link.content;
    await assert.rejects(validateBundle(manifest([link]), { artifactRoot: root }), e => e.code === 'BUNDLE_SYMLINK_BLOCKED');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('publisher refuses mock evidence and requires a pinned source', async () => {
  await assert.rejects(validateBundle(manifest([file('MXPilot Mock 模拟产物')])), e => e.code === 'BUNDLE_MOCK_EVIDENCE');
  await assert.rejects(validateBundle(manifest([file()], { source: { ...source, commit: 'main' } })), e => e.code === 'BUNDLE_SOURCE_UNPINNED');
});

test('publisher blocks binary, signed URLs, exact secrets and forged validated objects', async () => {
  await assert.rejects(validateBundle(manifest([file('safe\0binary')])), e => e.code === 'BUNDLE_BINARY_BLOCKED');
  await assert.rejects(validateBundle(manifest([file('https://storage.example/artifact?X-Amz-Signature=abc')])), e => e.code === 'BUNDLE_SIGNED_URL_DETECTED');
  await assert.rejects(validateBundle(manifest([file('opaque-credential-value')]), { secrets: ['opaque-credential-value'] }), e => e.code === 'BUNDLE_SECRET_DETECTED');
  const destination = await mkdtemp(path.join(os.tmpdir(), 'mxpilot-publisher-'));
  try {
    await assert.rejects(writeValidatedBundle({ files: [], manifest_sha256: 'a'.repeat(64) }, destination), e => e.code === 'BUNDLE_NOT_VALIDATED');
    const bundle = await validateBundle(manifest());
    await writeFile(path.join(destination, 'existing.txt'), 'safe');
    await assert.rejects(writeValidatedBundle(bundle, destination), e => e.code === 'BUNDLE_DESTINATION_EXISTS');
  } finally { await rm(destination, { recursive: true, force: true }); }
});

test('publisher supports explicitly approved code and reports without claiming GPU measurement', async () => {
  const code = file('print("hello")\n# mock_fixture implements the product mock mode\n', { path: 'src/main.py', kind: 'source_code' });
  const m = manifest([code], { evidence: { status: 'not_measured', outcome: 'partial' } });
  const result = await validateBundle(m);
  assert.equal(result.manifest.evidence.status, 'not_measured');
  assert.equal(result.manifest.evidence.outcome, 'partial');
  assert.equal(Object.isFrozen(result.manifest.evidence), true);
  await assert.rejects(validateBundle({ ...m, files: [{ ...code, demo: true }] }), e => e.code === 'BUNDLE_MOCK_EVIDENCE');
});
