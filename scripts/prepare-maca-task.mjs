import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { prepareMacaTask, readMacaWiki } from '../backend/maca-wiki.mjs';
import { validateResearch } from '../backend/local-research.mjs';

const [planPath, environmentPath, option] = process.argv.slice(2);
const root = fileURLToPath(new URL('..', import.meta.url));
try {
  if (!planPath || !environmentPath || (option && option !== '--json')) {
    throw new Error('Usage: node scripts/prepare-maca-task.mjs <frozen-plan.json> <target-environment.json> [--json]');
  }
  const [plan, environment, wiki] = await Promise.all([
    readFile(planPath, 'utf8').then(JSON.parse), readFile(environmentPath, 'utf8').then(JSON.parse), readMacaWiki({ root }),
  ]);
  const task = prepareMacaTask({ ...plan, ...validateResearch(plan, 'plans') }, environment, wiki);
  process.stdout.write((option === '--json' ? JSON.stringify(task, null, 2) : task.prompt) + '\n');
} catch (error) {
  process.stderr.write((error.code || error.message) + '\n');
  process.exitCode = 1;
}
