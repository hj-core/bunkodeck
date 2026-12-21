import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  // One worker: each spec launches its own persistent Chromium with the extension.
  workers: 1,
  timeout: 30_000,
  use: {
    trace: 'on-first-retry',
  },
});
