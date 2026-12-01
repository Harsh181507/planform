import { defineConfig } from '@playwright/test';

// CI machines draw 3D in software, a few frames a second. More patience, the same checks.
const ci = !!process.env.CI;

/** Runs against the started Docker stack. Set E2E_CHANNEL=chrome to use an installed browser. */
export default defineConfig({
  testDir: './tests', timeout: ci ? 240_000 : 60_000, expect: { timeout: ci ? 30_000 : 5_000 }, workers: 1, reporter: 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8080', channel: process.env.E2E_CHANNEL, trace: 'retain-on-failure',
  },
});
