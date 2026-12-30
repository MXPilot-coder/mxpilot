import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const DEFAULT_MAX_FILE_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_BYTES = 12 * 1024 * 1024;
const ALLOWED_KINDS = new Set([
  'source_diff', 'benchmark_summary', 'correctness_report', 'manifest',
  'report', 'license', 'documentation', 'environment', 'checkpoint', 'source_code'
]);
const BLOCKED_EXTENSIONS = new Set([
  '.bin', '.ckpt', '.gguf', '.h5', '.onnx', '.parquet', '.pt', '.pth',
  '.safetensors', '.tar', '.tgz', '.zip', '.npz', '.npy', '.pkl', '.joblib',
  '.pem', '.key', '.p12', '.pfx'
]);
const SHA256 = /^[a-f0-9]{64}$/i;
const COMMIT = /^[a-f0-9]{40,64}$/i;
const VALIDATED = new WeakSet();
const CODE_EXTENSIONS = new Set(['.py', '.c', '.cc', '.cpp', '.cu', '.h', '.hpp', '.cuh', '.js', '.mjs', '.ts', '.css', '.html']);
const TEXT_EXTENSIONS = new Set(['.diff', '.patch', '.json', '.jsonl', '.md', '.txt', '.rst', '.csv', '.toml', '.yaml', '.yml', '.lock', ...CODE_EXTENSIONS]);

const fail = (code, message, details = {}) => {
  const error = new Error(message);
  Object.assign(error, { status: 422, code, details });
  throw error;
};

const canonical = value => value === undefined ? 'null'
  : value === null || typeof value !== 'object' ? JSON.stringify(value)
    : Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
      : `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;

const digest = value => createHash('sha256').update(canonical(value), 'utf8').digest('hex');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function validateRelativePath(value, label = 'path') {
  if (typeof value !== 'string' || !value || value.includes('\\') || value.includes('\0')) fail('BUNDLE_PATH_INVALID', `${label} 必须是非空 POSIX 相对路径`);
  if (value.startsWith('/') || value.includes(':') || value.split('/').includes('..')) fail('BUNDLE_PATH_INVALID', `${label} 不能是绝对路径或包含 ..`);
  if (value.split('/').some(part => !part || part === '.')) fail('BUNDLE_PATH_INVALID', `${label} 包含空路径段或 .`);
  if (path.posix.normalize(value) !== value) fail('BUNDLE_PATH_INVALID', `${label} 不是规范化相对路径`);
  if (value.split('/').some(part => /^\.git(?:hub|lab)?$/i.test(part))) fail('BUNDLE_PATH_BLOCKED', `${label} 不能写入版本控制元数据目录`);
  if (value.split('/').some(part => /^\.env/i.test(part))) fail('BUNDLE_PATH_BLOCKED', `${label} 不能写入环境凭据文件`);
  if (value.split('/').some(part => /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) fail('BUNDLE_PATH_INVALID', `${label} 包含不安全的 Windows 路径名`);
  if (BLOCKED_EXTENSIONS.has(path.posix.extname(value).toLowerCase())) fail('BUNDLE_FILE_TYPE_BLOCKED', `不允许发布此文件类型: ${value}`);
  return value;
}

function scanSecrets(text, suppliedSecrets = []) {
  const content = String(text);
  for (const secret of suppliedSecrets) {
    if (typeof secret === 'string' && secret.length >= 8 && content.includes(secret)) fail('BUNDLE_SECRET_DETECTED', '产物包含已登记的敏感凭据');
  }
  const patterns = [
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i,
    /\b(?:(?:ghp|gho|github_pat)_|(?:glpat|xox[baprs])-)[-_a-z0-9]{12,}/i,
    /\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}/,
    /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/i,
    /\b(?:api[_-]?key|access[_-]?token|secret|password|passwd|private[_-]?key)\s*[:=]\s*["']?[A-Za-z0-9._~+/=-]{16,}/i
  ];
  if (patterns.some(pattern => pattern.test(content))) fail('BUNDLE_SECRET_DETECTED', '产物疑似包含凭据或私钥');
  if (/https?:\/\/[^\s"<>]+[?&](?:X-Amz-Signature|X-Amz-Credential|sig|signature|token|access_token|download_ticket|ticket)=/i.test(content)) fail('BUNDLE_SIGNED_URL_DETECTED', '产物包含短期签名或凭据下载地址');
}

function rejectDemo(manifest, content, file) {
  if (manifest.demo === true || manifest.evidence?.demo === true || file?.demo === true || /^(?:mock|demo|measured_demo|mock_fixture)$/i.test(manifest.evidence?.status || '')) fail('BUNDLE_MOCK_EVIDENCE', '模拟证据不能发布为真实研究成果');
  // Product source may implement Mock mode. This is distinct from publishing Mock evidence as a measured result.
  if (file?.kind !== 'source_code' && /MXPilot Mock|mock[_ -]?fixture|模拟产物|非真实源码补丁/i.test(content)) fail('BUNDLE_MOCK_EVIDENCE', '产物内容标记为模拟数据，不能发布为真实成果');
}

function digestInput(manifest, files) {
  return {
    schema_version: manifest.schema_version,
    run_id: manifest.run_id,
    source: manifest.source,
    evidence: manifest.evidence,
    files: files.map(file => ({ path: file.path, sha256: file.sha256, size_bytes: file.size_bytes, kind: file.kind }))
      .sort((a, b) => a.path.localeCompare(b.path))
  };
}

async function ensureNoSymlink(absolute) {
  let current = path.parse(absolute).root;
  for (const segment of absolute.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    const stat = await lstat(current).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    if (stat?.isSymbolicLink()) fail('BUNDLE_SYMLINK_BLOCKED', '产物路径包含符号链接');
  }
}

export function canonicalManifest(manifest, files = manifest?.files || []) {
  return digestInput({ ...manifest, source: validateSource(manifest?.source) }, files.map(file => ({ ...file, sha256: typeof file.sha256 === 'string' ? file.sha256.toLowerCase() : file.sha256 })));
}

export function manifestDigest(manifest, files = manifest?.files || []) {
  return digest(canonicalManifest(manifest, files));
}

async function readArtifact(root, sourcePath, maxFileBytes) {
  const relative = validateRelativePath(sourcePath, 'sourcePath');
  const rootResolved = path.resolve(root);
  const absolute = path.resolve(rootResolved, relative);
  if (absolute !== rootResolved && !absolute.startsWith(rootResolved + path.sep)) fail('BUNDLE_SOURCE_OUTSIDE_ROOT', 'sourcePath 超出受控 artifactRoot');
  await ensureNoSymlink(rootResolved);
  let current = rootResolved;
  for (const segment of relative.split('/')) {
    current = path.join(current, segment);
    const info = await lstat(current).catch(error => fail('BUNDLE_SOURCE_MISSING', `找不到 sourcePath: ${sourcePath}`, { cause: error.code }));
    if (info.isSymbolicLink()) fail('BUNDLE_SYMLINK_BLOCKED', `不允许通过符号链接读取 sourcePath: ${sourcePath}`);
  }
  const info = await lstat(absolute);
  if (!info.isFile()) fail('BUNDLE_SOURCE_NOT_FILE', `sourcePath 不是普通文件: ${sourcePath}`);
  if (info.size > maxFileBytes) fail('BUNDLE_FILE_TOO_LARGE', `文件超过单文件限制: ${sourcePath}`);
  return readFile(absolute);
}

function validateSource(source) {
  if (!source || typeof source !== 'object') fail('BUNDLE_SOURCE_INVALID', '发布清单缺少 source');
  let url;
  try { url = new URL(source.repository_url); } catch { fail('BUNDLE_SOURCE_INVALID', 'source.repository_url 必须是无凭据的固定 HTTP(S) 地址'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || /\s/.test(source.repository_url)) fail('BUNDLE_SOURCE_INVALID', 'source.repository_url 必须是无凭据的固定 HTTP(S) 地址');
  if (typeof source.commit !== 'string' || !COMMIT.test(source.commit)) fail('BUNDLE_SOURCE_UNPINNED', '发布必须绑定完整 commit SHA');
  if (typeof source.license !== 'string' || !source.license.trim()) fail('BUNDLE_LICENSE_REQUIRED', '发布必须记录许可证');
  return { repository_url: source.repository_url, commit: source.commit.toLowerCase(), license: source.license, ...(source.subdirectory ? { subdirectory: validateRelativePath(source.subdirectory, 'subdirectory') } : {}) };
}

export async function validateBundle(manifest, options = {}) {
  if (!manifest || typeof manifest !== 'object' || manifest.schema_version !== 1) fail('BUNDLE_SCHEMA_INVALID', '仅支持 schema_version=1 的发布清单');
  const suppliedSecrets = Array.isArray(options.secrets) ? options.secrets : [];
  for (const secret of suppliedSecrets) if (typeof secret === 'string' && secret.length >= 8 && JSON.stringify(manifest).includes(secret)) fail('BUNDLE_SECRET_DETECTED', '产物包含已登记的敏感凭据');
  if (typeof manifest.run_id !== 'string' || !manifest.run_id) fail('BUNDLE_SCHEMA_INVALID', '发布清单缺少 run_id');
  const source = validateSource(manifest.source);
  const evidence = manifest.evidence && structuredClone(manifest.evidence);
  if (!evidence || typeof evidence !== 'object' || typeof evidence.status !== 'string' || typeof evidence.outcome !== 'string') fail('BUNDLE_EVIDENCE_INVALID', '发布清单必须记录 evidence.status 与 evidence.outcome');
  const rawFiles = manifest.files;
  if (!Array.isArray(rawFiles) || rawFiles.length < 1 || rawFiles.length > 200) fail('BUNDLE_FILES_INVALID', '发布清单必须包含 1–200 个显式文件');
  const seen = new Set();
  const files = [];
  let total = 0;
  const maxFile = Number.isInteger(options.maxFileBytes) && options.maxFileBytes > 0 ? options.maxFileBytes : DEFAULT_MAX_FILE_BYTES;
  const maxTotal = Number.isInteger(options.maxTotalBytes) && options.maxTotalBytes > 0 ? options.maxTotalBytes : DEFAULT_MAX_TOTAL_BYTES;
  scanSecrets(canonical({ source, evidence, run_id: manifest.run_id }), suppliedSecrets);
  rejectDemo(manifest, '');
  for (const raw of rawFiles) {
    if (!raw || typeof raw !== 'object') fail('BUNDLE_FILE_INVALID', '文件条目必须是对象');
    const filePath = validateRelativePath(raw.path);
    if (seen.has(filePath.toLowerCase())) fail('BUNDLE_DUPLICATE_PATH', `文件路径重复: ${filePath}`);
    seen.add(filePath.toLowerCase());
    if (['mxpilot_publication.md', 'mxpilot-manifest.json'].includes(filePath.toLowerCase())) fail('BUNDLE_PATH_BLOCKED', '文件路径与 Publisher 生成元数据冲突');
    if (!ALLOWED_KINDS.has(raw.kind)) fail('BUNDLE_KIND_INVALID', '不允许的发布文件类型');
    const extension = path.posix.extname(filePath).toLowerCase();
    if (!TEXT_EXTENSIONS.has(extension) && !/^(?:LICENSE|NOTICE|COPYING)(?:\.[A-Za-z0-9-]+)?$/i.test(path.posix.basename(filePath))) fail('BUNDLE_FILE_TYPE_BLOCKED', `仅允许约定的文本产物类型: ${filePath}`);
    if (raw.kind === 'source_diff' && !['.diff', '.patch'].includes(extension)) fail('BUNDLE_FILE_TYPE_BLOCKED', 'source_diff 必须使用 .diff 或 .patch');
    if (raw.kind === 'source_code' && !CODE_EXTENSIONS.has(extension)) fail('BUNDLE_FILE_TYPE_BLOCKED', 'source_code 必须使用已允许的源码扩展名');
    if (raw.content !== undefined && raw.sourcePath !== undefined) fail('BUNDLE_FILE_INVALID', `${filePath} 不能同时提供 content 与 sourcePath`);
    let bytes;
    if (raw.sourcePath !== undefined) {
      if (!options.artifactRoot) fail('BUNDLE_SOURCE_ROOT_REQUIRED', 'sourcePath 需要 artifactRoot');
      bytes = await readArtifact(options.artifactRoot, raw.sourcePath, maxFile);
    } else if (typeof raw.content === 'string') bytes = Buffer.from(raw.content, 'utf8');
    else fail('BUNDLE_FILE_CONTENT_REQUIRED', `${filePath} 缺少 content 或 sourcePath`);
    if (bytes.length > maxFile) fail('BUNDLE_FILE_TOO_LARGE', `文件超过单文件限制: ${filePath}`);
    total += bytes.length;
    if (total > maxTotal) fail('BUNDLE_TOTAL_TOO_LARGE', '发布清单超过总大小限制');
    const actualSha = sha256(bytes);
    if (!SHA256.test(String(raw.sha256 || '')) || raw.sha256.toLowerCase() !== actualSha) fail('BUNDLE_DIGEST_MISMATCH', `文件 SHA256 不匹配: ${filePath}`);
    if (!Number.isInteger(raw.size_bytes) || raw.size_bytes !== bytes.length) fail('BUNDLE_SIZE_MISMATCH', `文件大小不匹配: ${filePath}`);
    const content = bytes.toString('utf8');
    if (content.includes('\0') || !Buffer.from(content, 'utf8').equals(bytes)) fail('BUNDLE_BINARY_BLOCKED', `文件必须是有效 UTF-8 文本: ${filePath}`);
    scanSecrets(content, suppliedSecrets);
    rejectDemo(manifest, content, raw);
    files.push({ path: filePath, kind: raw.kind, sha256: actualSha, size_bytes: bytes.length, content });
  }
  const normalizedManifest = { schema_version: 1, run_id: manifest.run_id, source, evidence, files: files.map(({ path: filePath, kind, sha256: checksum, size_bytes }) => ({ path: filePath, kind, sha256: checksum, size_bytes })) };
  const calculated = manifestDigest(normalizedManifest, normalizedManifest.files);
  if (manifest.manifest_sha256 !== undefined && (typeof manifest.manifest_sha256 !== 'string' || manifest.manifest_sha256.toLowerCase() !== calculated)) fail('BUNDLE_MANIFEST_DIGEST_MISMATCH', '发布清单 manifest_sha256 不匹配');
  const freeze = value => { if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); } return value; };
  const validated = freeze({ manifest: structuredClone(normalizedManifest), manifest_sha256: calculated, files, total_bytes: total });
  VALIDATED.add(validated);
  return validated;
}

function publicationReadme(bundle) {
  const { manifest, manifest_sha256 } = bundle;
  return `# MXPilot Research Publication\n\n` +
    `- Source: ${manifest.source.repository_url}@${manifest.source.commit}\n` +
    `- License: ${manifest.source.license}\n` +
    `- Run: ${manifest.run_id}\n` +
    `- Evidence status: ${manifest.evidence.status}\n` +
    `- Outcome: ${manifest.evidence.outcome}\n` +
    `- Artifact manifest SHA256: ${manifest_sha256}\n\n` +
    `This branch contains only explicitly listed, digest-verified research artifacts. ` +
    `It does not claim that an unmeasured or failed run succeeded.\n`;
}

export async function writeValidatedBundle(bundle, destination) {
  if (!VALIDATED.has(bundle)) fail('BUNDLE_NOT_VALIDATED', '必须先通过 validateBundle');
  const root = path.resolve(destination);
  await ensureNoSymlink(root);
  await mkdir(root, { recursive: true });
  await ensureNoSymlink(root);
  if ((await readdir(root)).length) fail('BUNDLE_DESTINATION_EXISTS', '发布目标必须是空目录');
  for (const file of bundle.files) {
    const target = path.resolve(root, file.path);
    if (target !== root && !target.startsWith(root + path.sep)) fail('BUNDLE_PATH_INVALID', '目标文件超出发布目录');
    await ensureNoSymlink(target);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, file.content, { encoding: 'utf8', flag: 'wx' }).catch(error => {
      if (error.code === 'EEXIST') fail('BUNDLE_DESTINATION_EXISTS', `发布目录已存在同名文件: ${file.path}`);
      throw error;
    });
  }
  await writeFile(path.join(root, 'MXPILOT_PUBLICATION.md'), publicationReadme(bundle), { encoding: 'utf8', flag: 'wx' });
  await writeFile(path.join(root, 'mxpilot-manifest.json'), JSON.stringify({ ...bundle.manifest, manifest_sha256: bundle.manifest_sha256 }, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  return { destination: root, manifest_sha256: bundle.manifest_sha256, files: bundle.files.length + 2, total_bytes: bundle.total_bytes };
}

export { ALLOWED_KINDS };
