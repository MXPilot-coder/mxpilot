import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PublisherVault } from '../backend/publisher-vault.mjs';
import { GitlinkAdapter } from '../backend/gitlink.mjs';

// Administrative stdin import: the credential never appears in argv, a URL or output.
try {
  let token = ''; for await (const chunk of process.stdin) token += chunk;
  token = token.trim();
  const account = await new GitlinkAdapter({ token }).whoami();
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const result = await new PublisherVault(path.join(root, '.data')).set(token);
  token = '';
  console.log(JSON.stringify({ ...result, account }));
} catch (error) {
  console.log(JSON.stringify({ error: { code: error.status ? error.code : 'CREDENTIAL_IMPORT_FAILED', message: error.status ? error.message : '发布凭据导入失败' } }));
  process.exitCode = 1;
}
