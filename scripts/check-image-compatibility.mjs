import { readFile } from 'node:fs/promises';
import { assessImageCompatibility } from '../backend/image-compatibility.mjs';

const [file, ...extra] = process.argv.slice(2);
if (!file || extra.length) {
  console.error('Usage: node scripts/check-image-compatibility.mjs <inventory.json>');
  process.exitCode = 1;
} else {
  try {
    const input = JSON.parse(await readFile(file, 'utf8'));
    const result = assessImageCompatibility(input);
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.execution_allowed ? 0 : result.status === 'incompatible' ? 2 : 3;
  } catch (error) {
    console.error(JSON.stringify({ error: { code: 'IMAGE_INVENTORY_UNREADABLE', message: error instanceof SyntaxError ? '清单不是有效 JSON' : '无法读取镜像清单' } }));
    process.exitCode = 1;
  }
}
