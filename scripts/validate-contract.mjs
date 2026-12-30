import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const contract = JSON.parse(await readFile(path.join(root, 'openapi.json'), 'utf8'));
const failures = [];
const assert = (condition, message) => { if (!condition) failures.push(message); };
const resolve = ref => ref.startsWith('#/') ? ref.slice(2).split('/').reduce((v, key) => v?.[key.replaceAll('~1', '/').replaceAll('~0', '~')], contract) : undefined;
const walk = (value, location = '#') => {
  if (!value || typeof value !== 'object') return;
  if (value.$ref) assert(resolve(value.$ref) !== undefined, `Unresolved ref at ${location}: ${value.$ref}`);
  if (value.type === 'object' && value.properties && value.required) {
    for (const name of value.required) assert(name in value.properties, `Required property ${name} missing at ${location}`);
  }
  if (value.type === 'array') assert(value.items, `Array items missing at ${location}`);
  for (const [key, item] of Object.entries(value)) walk(item, `${location}/${key}`);
};
walk(contract);
assert(contract.openapi === '3.1.0', 'OpenAPI 3.1.0 required');
assert(contract.info?.version === 'console-api-v1-draft', 'Contract version mismatch');
const ids = new Set();
let operationCount = 0;
for (const [route, methods] of Object.entries(contract.paths || {})) {
  assert(/^\/(api|local|worker)\/v1\//.test(route), `Mixed or legacy namespace: ${route}`);
  for (const [method, operation] of Object.entries(methods)) {
    if (!['get','post','put','patch','delete','head','options'].includes(method)) continue;
    operationCount++;
    assert(operation.operationId && !ids.has(operation.operationId), `Missing/duplicate operationId: ${route}`);
    ids.add(operation.operationId);
    assert(Object.keys(operation.responses || {}).some(code => /^2\d\d$/.test(code)), `Success response missing: ${route}`);
    const parameters = (operation.parameters || []).map(p => p.$ref ? resolve(p.$ref) : p);
    for (const placeholder of [...route.matchAll(/\{([^}]+)\}/g)].map(m => m[1])) {
      assert(parameters.some(p => p?.name === placeholder && p.in === 'path' && p.required), `Path parameter ${placeholder} missing: ${route}`);
    }
    if (['post','put','patch','delete'].includes(method)) {
      assert(parameters.some(p => p?.name === 'Idempotency-Key' && p.required), `Idempotency header missing: ${route}`);
      if (!route.startsWith('/worker/')) assert(parameters.some(p => p?.name === 'X-CSRF-Token' && p.required), `CSRF header missing: ${route}`);
    }
    if (route.startsWith('/worker/') && !route.endsWith('/enroll')) {
      assert(operation.security?.some(s => 'WorkerBearer' in s), `Worker independent identity missing: ${route}`);
    }
    if (route.startsWith('/api/') || route.startsWith('/local/')) {
      assert(!operation.security?.some(s => 'WorkerBearer' in s), `Worker identity leaked into UI namespace: ${route}`);
    }
    if (operation.responses?.['202']) {
      const schema = operation.responses['202'].content?.['application/json']?.schema;
      assert(schema?.$ref === '#/components/schemas/OperationAccepted', `202 operation envelope missing: ${route}`);
    }
  }
}
for (const schema of ['Project','Estimate','Plan','Run','Decision','Policy','Event','Publication','Lease','TaskSpec']) {
  assert(contract.components?.schemas?.[schema], `Core schema ${schema} missing`);
}
assert(contract.components?.schemas?.DecisionResolve?.required?.includes('action_digest'), 'Decision digest binding missing');
assert(contract.components?.schemas?.DecisionResolve?.required?.includes('expected_version'), 'Decision optimistic concurrency missing');
assert(contract.components?.schemas?.ModelImport?.allOf?.length === 2, 'Worker-path model import constraints missing');
if (failures.length) { console.error(failures.join('\n')); process.exitCode = 1; }
else console.log(`Contract valid: ${Object.keys(contract.paths).length} paths, ${operationCount} operations, ${Object.keys(contract.components.schemas).length} schemas; refs, namespaces, concurrency envelopes and security checks passed.`);
