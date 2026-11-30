import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { CATALOG } from './catalog';

const out = resolve(process.argv[2] ?? 'catalog.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(CATALOG, null, 1) + '\n');
console.log(`wrote ${out}`);
