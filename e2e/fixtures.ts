import { fileURLToPath } from 'node:url';
import {
  type BrowserContext,
  test as base,
  chromium,
  type Page,
  type Worker,
} from '@playwright/test';

const extensionPath = fileURLToPath(new URL('../.output/chrome-mv3', import.meta.url));

/** A Chromium context with the built extension loaded. */
export const test = base.extend<{ extensionContext: BrowserContext }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires the empty dependency pattern.
  extensionContext: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
        // A provider request that escapes the mock fails locally instead of reaching the provider.
        '--host-resolver-rules=MAP opencode.ai ~NOTFOUND, MAP generativelanguage.googleapis.com ~NOTFOUND',
      ],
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

/** The extension's service worker, or a failure. */
export function workerOf(context: BrowserContext): Worker {
  const worker = context.serviceWorkers()[0];
  if (worker === undefined) {
    throw new Error('Missing service worker');
  }
  return worker;
}

/** What the options page opener patches. */
export interface OptionsPageOptions {
  /** Delays every worker message, for the loading state. */
  delayWorkerRepliesMs?: number;
}

/** Opens the options page of the loaded extension. */
export async function optionsPage(
  context: BrowserContext,
  options: OptionsPageOptions = {},
): Promise<Page> {
  const url = new URL(workerOf(context).url());
  const page = await context.newPage();
  if (options.delayWorkerRepliesMs !== undefined) {
    await page.addInitScript((delay) => {
      const { chrome } = globalThis as unknown as {
        chrome?: {
          runtime?: { sendMessage(message: unknown): Promise<unknown> };
        };
      };
      if (chrome?.runtime === undefined) {
        return;
      }
      const runtime = chrome.runtime;
      const original = runtime.sendMessage.bind(runtime);
      runtime.sendMessage = async (message: unknown) => {
        await new Promise((resolve) => setTimeout(resolve, delay));
        return original(message);
      };
    }, options.delayWorkerRepliesMs);
  }
  await page.goto(`${url.protocol}//${url.host}/options.html`);
  return page;
}
