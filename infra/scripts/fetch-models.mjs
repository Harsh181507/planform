// Downloads the models named in infra/models.lock.json into ./models and checks them.
// Usage: node infra/scripts/fetch-models.mjs [--with-metric]
// The metric depth model states no licence. Fetch it for evaluation only, until that is settled.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const lock = JSON.parse(readFileSync(join(root, 'infra/models.lock.json'), 'utf8'));
const metric = process.argv.includes('--with-metric');

async function sha256(path) {
  const h = createHash('sha256');
  await pipeline(createReadStream(path), h);
  return h.digest('hex');
}
async function good(path, f) {
  return existsSync(path) && statSync(path).size === f.size && (!f.sha256 || (await sha256(path)) === f.sha256);
}
for (const [name, m] of Object.entries(lock)) {
  if (m.optional && !metric) continue;
  const dir = join(root, 'models', name);
  mkdirSync(dir, { recursive: true });
  for (const f of m.files) {
    const path = join(dir, f.name);
    if (await good(path, f)) continue;
    process.stdout.write(`${name}/${f.name} ${(f.size / 1e6).toFixed(1)} MB\n`);
    const part = `${path}.part`;
    const r = await fetch(`https://huggingface.co/${m.repo}/resolve/${m.revision}/${f.name}`);
    if (!r.ok) throw new Error(`${f.name}: ${r.status}`);
    await pipeline(Readable.fromWeb(r.body), createWriteStream(part));
    if (!(await good(part, f))) {
      rmSync(part, { force: true });
      throw new Error(`${name}/${f.name} does not match its checksum`);
    }
    renameSync(part, path);
  }
}
console.log('Models are in place.');
