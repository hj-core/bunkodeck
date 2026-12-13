import { fileURLToPath } from 'node:url';
import { type BrowserContext, test as base, chromium } from '@playwright/test';

const extensionPath = fileURLToPath(new URL('../.output/chrome-mv3', import.meta.url));

/** A Chromium context with the built extension loaded. */
export const test = base.extend<{ extensionContext: BrowserContext }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires the empty dependency pattern.
  extensionContext: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
    });
    if (context.serviceWorkers().length === 0) {
      await context.waitForEvent('serviceworker');
    }
    await use(context);
    await context.close();
  },
});

/** Re-exported matcher for the specs. */
export const expect = test.expect;
