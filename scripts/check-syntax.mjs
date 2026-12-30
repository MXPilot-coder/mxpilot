import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = ['server.mjs'];
async function collect(directory) {
  const entries = await readdir(path.join(root, directory), { withFileTypes: true });
  for (const entry of entries) {
    const relative = path.join(directory, entry.name);
    if (entry.isDirectory()) await collect(relative);
    else if (entry.isFile() && /\.(?:js|mjs)$/.test(entry.name)) files.push(relative);
  }
}
for (const directory of ['src', 'backend', 'scripts', 'tests']) await collect(directory);
let failures = 0;
for (const file of files.sort()) {
  const result = spawnSync(process.execPath, ['--check', path.join(root, file)], { cwd: root, encoding: 'utf8', windowsHide: true });
  if (result.error || result.status !== 0) {
    failures++;
    console.error(`Syntax check failed: ${file.replaceAll(path.sep, '/')}`);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.error) console.error(result.error.message);
  }
}
console.log(`Checked ${files.length} JavaScript files; ${failures} failure(s).`);
process.exitCode = failures ? 1 : 0;
