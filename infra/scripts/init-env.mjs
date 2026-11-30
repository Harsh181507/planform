// Creates .env from .env.example with random secrets. Refuses to replace an existing file. --add fills in what is missing.
import { randomBytes } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const secret = new Set(['MONGO_ROOT_PASSWORD', 'MONGO_APP_PASSWORD', 'REDIS_PASSWORD', 'INTERNAL_API_TOKEN', 'GRAFANA_PASSWORD']);
// Hex needs no escaping inside connection URLs.
const text = readFileSync(join(root, '.env.example'), 'utf8')
  .replace(/^([A-Z_]+)=$/gm, (line, key) => (secret.has(key) ? `${key}=${randomBytes(32).toString('hex')}` : line));
if (process.argv.includes('--add')) {
  // Settings that arrived after this .env was made. What is there is left alone.
  const path = join(root, '.env'), now = readFileSync(path, 'utf8');
  const missing = text.split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l) && !new RegExp(`^${l.split('=')[0]}=`, 'm').test(now));
  if (missing.length) appendFileSync(path, `${now.endsWith('\n') ? '' : '\n'}${missing.join('\n')}\n`);
  console.log(missing.length ? `Added ${missing.map((l) => l.split('=')[0]).join(', ')}` : 'Nothing to add');
  process.exit(0);
}
try {
  writeFileSync(join(root, '.env'), text, { flag: 'wx', mode: 0o600 });
  console.log('Wrote .env');
} catch (e) {
  if (e.code !== 'EEXIST') throw e;
  console.error('.env already exists. Delete it first if you really want new secrets: an existing database keeps its old passwords.');
  process.exit(1);
}
