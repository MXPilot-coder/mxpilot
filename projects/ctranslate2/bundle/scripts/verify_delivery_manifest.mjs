import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = path.resolve(root, process.argv[2] || 'delivery-manifest-r3.json');
const outputPath = process.argv[3] ? path.resolve(root, process.argv[3]) : null;
const sha256 = data => createHash('sha256').update(data).digest('hex');

function requireInsideRoot(file) {
  const relative = path.relative(root, file);
  if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) {
    throw new Error('Delivery manifest artifact escapes the trial directory');
  }
  return relative;
}

async function main() {
  const manifestBytes = await readFile(manifestPath);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const assessment = JSON.parse(await readFile(path.join(root, 'assessment.json'), 'utf8'));
  const raw = JSON.parse(await readFile(path.join(root, assessment.result.raw.path), 'utf8'));
  const errors = [];
  const checked = [];
  const paths = new Set();

  if (manifest.schema_version !== 1 || !Array.isArray(manifest.artifacts) || manifest.artifacts.length === 0) {
    throw new Error('Delivery manifest schema or artifact list is invalid');
  }
  if (manifest.project !== assessment.plan.project_id || manifest.source_commit !== assessment.plan.upstream_commit ||
      manifest.run_id !== raw.run_id || manifest.frozen_bundle_sha256 !== raw.frozen_bundle_sha256) {
    errors.push('delivery manifest identity differs from the bound C550 result');
  }
  if (manifest.artifacts.some(item => ['assessment.json', 'delivery-manifest-r3.json', 'delivery-manifest-verification.json'].includes(item.path))) {
    errors.push('delivery manifest contains a recursive or separately verified self-reference');
  }

  for (const artifact of manifest.artifacts) {
    const file = path.resolve(root, artifact.path);
    requireInsideRoot(file);
    if (paths.has(artifact.path)) {
      errors.push(`duplicate manifest path ${artifact.path}`);
      continue;
    }
    paths.add(artifact.path);
    const bytes = await readFile(file).catch(() => null);
    if (!bytes) {
      errors.push(`missing artifact ${artifact.path}`);
      continue;
    }
    const actualSha = sha256(bytes);
    const size = bytes.length;
    if (actualSha !== artifact.sha256) errors.push(`SHA-256 mismatch ${artifact.path}`);
    if (size !== artifact.size) errors.push(`size mismatch ${artifact.path}`);
    checked.push({ path: artifact.path, sha256: actualSha, size_bytes: size, passed: actualSha === artifact.sha256 && size === artifact.size });
  }

  const manifestSha = sha256(manifestBytes);
  const resultBinding = assessment.result.delivery?.path === path.relative(root, manifestPath).replace(/\\/g, '/') &&
    assessment.result.delivery?.sha256 === manifestSha;
  if (!resultBinding) errors.push('assessment.result.delivery does not bind this manifest file');

  const report = {
    schema_version: 1,
    project: manifest.project,
    run_id: raw.run_id,
    delivery_manifest_path: path.relative(root, manifestPath).replace(/\\/g, '/'),
    delivery_manifest_sha256: manifestSha,
    assessment_plan_sha256: assessment.result.plan_sha256,
    artifacts_checked: checked.length,
    result_binding: resultBinding,
    checks: {
      manifest_identity: !errors.some(error => error.startsWith('delivery manifest identity')),
      all_artifact_hashes_and_sizes_match: checked.length === manifest.artifacts.length && checked.every(item => item.passed),
      assessment_result_binds_manifest: resultBinding,
      no_recursive_manifest_reference: !errors.some(error => error.startsWith('delivery manifest contains')),
    },
    errors,
  };
  report.passed = errors.length === 0 && Object.values(report.checks).every(Boolean);
  const output = JSON.stringify(report, null, 2) + '\n';
  if (outputPath) await writeFile(path.resolve(root, outputPath), output, { encoding: 'utf8' });
  process.stdout.write(output);
  if (!report.passed) process.exitCode = 1;
}

main().catch(error => {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
});
