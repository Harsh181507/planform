import { defineConfig } from '@playwright/test';

/** Runs against the started Docker stack. Set E2E_CHANNEL=chrome to use an installed browser. */
export default defineConfig({
  testDir: './tests', timeout: 60_000, workers: 1, reporter: 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8080', channel: process.env.E2E_CHANNEL, trace: 'retain-on-failure',
  },
});
