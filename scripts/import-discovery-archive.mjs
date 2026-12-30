import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { writeFile, rename } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { importDiscoveryArchive, readDiscoveryArchive } from '../backend/discovery-archive.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  const archive = await importDiscoveryArchive({ root });
  const snapshot = await readDiscoveryArchive({ root });
  const snapshotPath = 'docs/discovery-archive.snapshot.json';
  const snapshotFile = path.join(root, snapshotPath), temporary = snapshotFile + '.' + randomUUID() + '.tmp';
  await writeFile(temporary, JSON.stringify(snapshot, null, 2) + '\n', { flag: 'wx' });
  await rename(temporary, snapshotFile);
  console.log(JSON.stringify({ changed: archive.changed, archive_id: archive.archive_id, candidate_count: archive.candidate_count, summary: archive.summary, file: '.data/discovery-archive.json', compatibility_snapshot: snapshotPath, read_only: true, execution_authorized: false }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ code: error.code || 'DISCOVERY_ARCHIVE_IMPORT_FAILED', message: error.code === 'DISCOVERY_ARCHIVE_INVALID' ? error.message : '本地检索档案导入失败；未访问远端或修改 Mock 数据。' }));
  process.exitCode = 1;
}
