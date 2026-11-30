import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mongo = process.env.TEST_MONGO_URL ?? 'mongodb://127.0.0.1:27117';
Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGO_URL: `${mongo}/planform_test_${process.pid}_${process.env.JEST_WORKER_ID}`,
  REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6479/15',
  STORAGE_ROOT: mkdtempSync(join(tmpdir(), 'planform-')),
  INTERNAL_API_TOKEN: 'test-internal-token-test-internal-token',
  WEB_ORIGINS: 'http://localhost:3100',
  COOKIE_SECURE: 'false',
  MAX_UPLOAD_MB: '1',
  RECONCILE_INTERVAL_MS: '0',
  RECON_API_URL: '',
});
