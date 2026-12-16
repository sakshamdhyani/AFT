// Writes docs/user/api-endpoints.md from a running API's OpenAPI document.
//   node scripts/gen-api-docs.mjs [http://127.0.0.1:4000/openapi.json]
import { writeFileSync } from 'node:fs';

const url = process.argv[2] ?? 'http://127.0.0.1:4000/openapi.json';
const spec = await (await fetch(url)).json();
const groups = new Map();
for (const [path, ops] of Object.entries(spec.paths)) {
  if (!path.startsWith('/admin/api/v1/')) continue;
  for (const [method, op] of Object.entries(ops)) {
    const tag = op.tags?.[0] ?? 'other';
    if (!groups.has(tag)) groups.set(tag, []);
    groups.get(tag).push({ method: method.toUpperCase(), path: path.slice('/admin/api/v1'.length), op });
  }
}
const params = (op) =>
  (op.parameters ?? [])
    .filter((p) => p.in === 'query')
    .map((p) => `\`${p.name}\``)
    .join(', ');
const body = (op) => {
  const s = op.requestBody?.content?.['application/json']?.schema;
  if (!s?.properties) return '';
  const req = new Set(s.required ?? []);
  return Object.keys(s.properties)
    .map((k) => (req.has(k) ? `\`${k}\`*` : `\`${k}\``))
    .join(', ');
};
/** Plain words for routes without a summary. */
const ACTIONS = {
  clone: 'Duplicate',
  bulk: 'Bulk action on the given IDs',
  grid: 'Grid rows with statistics for a period',
  options: 'Name/ID pairs for pickers',
  restore: 'Restore from the archive',
  test: 'Test the connection',
  sync: 'Run now',
  duplicate: 'Duplicate',
  order: 'Save the order',
  equalize: 'Equalize weights',
  'postback-url': 'Postback URL to give the affiliate network',
};
function describe(method, path, op) {
  if (op.summary || op.description) return op.summary ?? op.description;
  const parts = path.split('/').filter(Boolean);
  const last = parts.at(-1);
  const item = last.startsWith('{');
  const noun = (item ? parts.at(-2) : last).replace(/[-_]/g, ' ');
  if (ACTIONS[last]) return ACTIONS[last];
  if (method === 'GET') return item ? `Read one (${noun})` : `List or read ${noun}`;
  if (method === 'POST') return item ? `Create ${noun}` : `Create or run: ${noun}`;
  if (method === 'PATCH') return `Update ${noun}`;
  if (method === 'PUT') return `Replace ${noun}`;
  if (method === 'DELETE') return item ? `Delete (${noun})` : `Delete ${noun}`;
  return '';
}
const out = [
  '# Admin API endpoints',
  '',
  'Generated from the OpenAPI document (`/openapi.json` on your server) by `scripts/gen-api-docs.mjs`.',
  'Every path is under `/admin/api/v1`. Body fields marked * are required. See [api.md](api.md) for',
  'authentication, errors and paging.',
  '',
];
for (const tag of [...groups.keys()].sort()) {
  out.push(`## ${tag[0].toUpperCase()}${tag.slice(1).replace(/[-_]/g, ' ')}`, '');
  out.push('| Method | Path | What it does | Query | Body |', '|---|---|---|---|---|');
  for (const { method, path, op } of groups.get(tag).sort((a, b) => a.path.localeCompare(b.path)))
    out.push(`| ${method} | \`${path}\` | ${describe(method, path, op)} | ${params(op)} | ${body(op)} |`);
  out.push('');
}
writeFileSync('docs/user/api-endpoints.md', out.join('\n'));
console.log(`docs/user/api-endpoints.md: ${[...groups.values()].flat().length} endpoints`);
