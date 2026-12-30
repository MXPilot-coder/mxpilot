import { readFile, writeFile, mkdir, rename, lstat } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';

export const DISCOVERY_AUDIT_FILE = 'docs/source-audit-2026-11-17.json';
const MAX_BYTES = 2 * 1024 * 1024;
const hash = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export class DiscoveryArchiveError extends Error {
  constructor(message = '检索档案校验失败；原文件保持不变，请核对备份。') {
    super(message); this.name = 'DiscoveryArchiveError'; this.code = 'DISCOVERY_ARCHIVE_INVALID'; this.status = 503;
  }
}
const fail = () => { throw new DiscoveryArchiveError(); };
const text = (value, nullable = false, maximum = 3000) => {
  if (nullable && value === null) return null;
  if (typeof value !== 'string' || !value.length || value.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) fail();
  return value;
};
const timestamp = value => {
  text(value, false, 64);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) fail();
  const [year, month, day, hour, minute, second] = value.slice(0, 19).match(/\d+/g).map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) fail();
  return value;
};
const sourceUrl = (value, nullable = false) => {
  if (nullable && value === null) return null;
  text(value, false, 2048);
  let url; try { url = new URL(value); } catch { fail(); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !['github.com', 'www.github.com', 'arxiv.org', 'www.gitlink.org.cn', 'gitlink.org.cn'].includes(url.hostname)) fail();
  return value;
};
const array = (value, maximum = 10000) => { if (!Array.isArray(value) || value.length > maximum) fail(); return value; };
const enumText = (value, allowed) => { if (!allowed.includes(value)) fail(); return value; };

function candidate(value) {
  if (!record(value) || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(value.id || '')) fail();
  const result = {
    id: value.id, kind: enumText(value.kind, ['repository', 'paper']), title: text(value.title),
    repository: text(value.repository, true, 300), url: sourceUrl(value.url),
    commit: value.commit === null ? null : text(value.commit, false, 64), commit_url: sourceUrl(value.commit_url, true),
    observed_at: timestamp(value.observed_at), reported_evidence_status: enumText(value.reported_evidence_status, ['source-reported']),
    origins: array(value.origins, 100).map(origin => {
      if (!record(origin)) fail();
      return { type: text(origin.type, false, 100), query: text(origin.query, true), category: text(origin.category, true, 100) };
    })
  };
  if (result.commit !== null && !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(result.commit)) fail();
  const check = value.source_check;
  if (!record(check)) fail();
  result.source_check = {
    url: sourceUrl(check.url), checked_at: timestamp(check.checked_at),
    result: enumText(check.result, ['reachable', 'timeout', 'unreachable', 'not_checked', 'error']),
    http_status: check.http_status === null ? null : check.http_status,
    final_url: sourceUrl(check.final_url, true),
    redirects: array(check.redirects, 20).map(redirect => {
      if (typeof redirect === 'string') return sourceUrl(redirect);
      if (!record(redirect)) fail();
      if (!Number.isInteger(redirect.status) || redirect.status < 300 || redirect.status > 399) fail();
      return { from: sourceUrl(redirect.from), to: sourceUrl(redirect.to), status: redirect.status };
    }),
    method: enumText(check.method, ['HEAD', 'GET'])
  };
  if (result.source_check.http_status !== null && (!Number.isInteger(result.source_check.http_status) || result.source_check.http_status < 100 || result.source_check.http_status > 599)) fail();
  if (check.error_code !== undefined) result.source_check.error_code = text(check.error_code, false, 100);
  return result;
}

function candidates(value) {
  const result = array(value).map(candidate);
  if (new Set(result.map(item => item.id)).size !== result.length) fail();
  return result;
}
function summary(items) {
  return {
    repositories: items.filter(item => item.kind === 'repository').length,
    papers: items.filter(item => item.kind === 'paper').length,
    reachable: items.filter(item => item.source_check.result === 'reachable').length,
    timeout: items.filter(item => item.source_check.result === 'timeout').length,
    missing_commit: items.filter(item => item.commit === null).length
  };
}
function source(value) {
  if (!record(value) || value.file !== DISCOVERY_AUDIT_FILE || !/^sha256:[a-f0-9]{64}$/.test(value.sha256 || '')) fail();
  if (value.endpoint !== 'http://127.0.0.1:48173/api/discovery' || value.method !== 'GET' || !Number.isSafeInteger(value.reported_candidate_count) || value.reported_candidate_count < 0) fail();
  return { file: value.file, sha256: value.sha256, endpoint: value.endpoint, method: 'GET', fetched_at: timestamp(value.fetched_at), reported_candidate_count: value.reported_candidate_count };
}
const limitations = value => array(value, 100).map(item => text(item));

function archivePayload(value) {
  if (!record(value) || value.schema_version !== 1 || value.read_only !== true || value.execution_authorized !== false || value.demo !== false) fail();
  const items = candidates(value.items), origin = source(value.source);
  if (value.archive_id !== origin.sha256 || value.candidate_count !== items.length || origin.reported_candidate_count !== items.length) fail();
  const calculated = summary(items);
  if (!record(value.summary) || Object.entries(calculated).some(([key, count]) => value.summary[key] !== count)) fail();
  return {
    schema_version: 1, available: true, read_only: true, execution_authorized: false, demo: false,
    archive_id: value.archive_id, captured_at: timestamp(value.captured_at), imported_at: timestamp(value.imported_at),
    source: origin, candidate_count: items.length, summary: calculated, items, limitations: limitations(value.limitations)
  };
}
async function readJSON(file) {
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_BYTES) fail();
  const bytes = await readFile(file);
  if (bytes.length > MAX_BYTES) fail();
  let value; try { value = JSON.parse(bytes.toString('utf8')); } catch { fail(); }
  return { bytes, value };
}
function validatedArchive(value) {
  const payload = archivePayload(value);
  if (value.content_sha256 !== hash(JSON.stringify(payload))) fail();
  return { ...payload, content_sha256: value.content_sha256 };
}

/** Reads only the explicit, persisted import; never contacts the old control plane or changes Mock state. */
export async function readDiscoveryArchive({ root, dataDir = path.join(root, '.data') } = {}) {
  try { return validatedArchive((await readJSON(path.join(dataDir, 'discovery-archive.json'))).value); }
  catch (error) {
    if (error.code === 'ENOENT') return { schema_version: 1, available: false, read_only: true, execution_authorized: false, demo: false, archive_id: null, captured_at: null, imported_at: null, source: null, candidate_count: 0, summary: summary([]), items: [], limitations: [] };
    if (error instanceof DiscoveryArchiveError) throw error;
    throw new DiscoveryArchiveError('无法读取检索档案；未将读取失败显示为空结果。');
  }
}

/** Explicit local-only import. An existing valid archive is preserved in an immutable hash-named history file. */
export async function importDiscoveryArchive({ root, dataDir = path.join(root, '.data'), now = new Date().toISOString() } = {}) {
  const audit = await readJSON(path.join(root, DISCOVERY_AUDIT_FILE));
  const raw = audit.value;
  if (!record(raw) || raw.audit_version !== 1 || !record(raw.source)) fail();
  const imported = timestamp(now), items = candidates(raw.candidates), digest = hash(audit.bytes);
  if (raw.summary?.candidate_count !== items.length || raw.source.reported_candidate_count !== items.length) fail();
  const old = await readDiscoveryArchive({ root, dataDir });
  if (old.available && old.source.sha256 === digest) return { ...old, changed: false };
  const payload = archivePayload({
    schema_version: 1, read_only: true, execution_authorized: false, demo: false,
    archive_id: digest, captured_at: timestamp(raw.source.fetched_at), imported_at: imported,
    source: { file: DISCOVERY_AUDIT_FILE, sha256: digest, ...raw.source },
    candidate_count: items.length, summary: summary(items), items, limitations: limitations(raw.limitations)
  });
  const history = path.join(dataDir, 'discovery-archives');
  await mkdir(history, { recursive: true });
  let archive = { ...payload, content_sha256: hash(JSON.stringify(payload)) };
  try {
    const previous = validatedArchive((await readJSON(path.join(history, digest.slice(7) + '.json'))).value);
    // A source digest identifies one immutable import, including its original import time.
    // Re-selecting an older source must reuse that version rather than create different bytes.
    if (previous.archive_id !== digest || previous.content_sha256 !== hash(JSON.stringify({ ...payload, imported_at: previous.imported_at }))) fail();
    archive = previous;
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  for (const version of [old.available ? old : null, archive].filter(Boolean)) {
    const file = path.join(history, version.archive_id.slice(7) + '.json');
    const bytes = JSON.stringify(version, null, 2) + '\n';
    try { await writeFile(file, bytes, { flag: 'wx' }); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const saved = validatedArchive((await readJSON(file)).value);
      if (saved.content_sha256 !== version.content_sha256) fail();
    }
  }
  const file = path.join(dataDir, 'discovery-archive.json'), temporary = file + '.' + randomUUID() + '.tmp';
  await writeFile(temporary, JSON.stringify(archive, null, 2) + '\n', { flag: 'wx' });
  await rename(temporary, file);
  return { ...archive, changed: true };
}
