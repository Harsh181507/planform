import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';
import { sceneShape } from './document';

const out = resolve(process.argv[2] ?? 'scene.schema.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(z.toJSONSchema(sceneShape, { io: 'input' }), null, 2) + '\n');
console.log(`wrote ${out}`);
