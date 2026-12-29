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
        '--host-resolver-rules=MAP opencode.ai ~NOTFOUND, MAP generativelanguage.googleapis.com ~NOTFOUND, MAP ai-gateway.vercel.sh ~NOTFOUND',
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
  /** Holds every worker message until the test releases it, for the loading state. */
  gateWorkerReplies?: boolean;
  /** Records the worker request types the options page sends. */
  trackWorkerRequests?: boolean;
  /** Holds listModels worker requests until the test resolves or fails them. */
  gateWorkerModels?: boolean;
  /** Holds readCatalog worker replies until the test releases them, for the open race. */
  gateCatalogReads?: boolean;
  /** The URL hash to open the options page with. */
  hash?: string;
}

/** Opens the options page of the loaded extension. */
export async function optionsPage(
  context: BrowserContext,
  options: OptionsPageOptions = {},
): Promise<Page> {
  const url = new URL(workerOf(context).url());
  const page = await context.newPage();
  if (options.gateWorkerReplies === true) {
    await page.addInitScript(() => {
      const { chrome } = globalThis as unknown as {
        chrome?: {
          runtime?: { sendMessage(message: unknown): Promise<unknown> };
        };
      };
      if (chrome?.runtime === undefined) {
        return;
      }
      const runtime = chrome.runtime;
      const gate = { open: false, waiters: [] as Array<() => void> };
      (globalThis as unknown as { __releaseWorkerReplies: () => void }).__releaseWorkerReplies =
        () => {
          gate.open = true;
          for (const waiter of gate.waiters.splice(0)) {
            waiter();
          }
        };
      const original = runtime.sendMessage.bind(runtime);
      runtime.sendMessage = async (message: unknown) => {
        if (!gate.open) {
          await new Promise<void>((resolve) => {
            gate.waiters.push(resolve);
          });
        }
        return original(message);
      };
    });
  }
  if (
    options.gateWorkerModels === true ||
    options.trackWorkerRequests === true ||
    options.gateCatalogReads === true
  ) {
    await page.addInitScript(
      (config) => {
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
        const workerRequests: string[] = [];
        const modelRequests: Array<{
          provider: string;
          resolve(reply: unknown): void;
        }> = [];
        const catalogRequests: Array<{
          site: string;
          workId: string;
          release: () => void;
        }> = [];
        (
          globalThis as unknown as { __optionsWorkerRequests?: () => string[] }
        ).__optionsWorkerRequests = () => workerRequests.slice();
        (
          globalThis as unknown as { __optionsModelRequests?: () => string[] }
        ).__optionsModelRequests = () => modelRequests.map((request) => request.provider);
        (
          globalThis as unknown as {
            __optionsCatalogRequests?: () => Array<{ site: string; workId: string }>;
          }
        ).__optionsCatalogRequests = () =>
          catalogRequests.map(({ site, workId }) => ({ site, workId }));
        (
          globalThis as unknown as {
            __releaseOptionsCatalogRequest?: (index: number) => void;
          }
        ).__releaseOptionsCatalogRequest = (index) => {
          const request = catalogRequests[index];
          if (request === undefined) {
            throw new Error(`options catalog request ${index} is not pending`);
          }
          request.release();
        };
        (
          globalThis as unknown as {
            __resolveOptionsModelRequest?: (index: number, models: string[]) => void;
          }
        ).__resolveOptionsModelRequest = (index, models) => {
          const request = modelRequests[index];
          if (request === undefined) {
            throw new Error(`options model request ${index} is not pending`);
          }
          request.resolve({ type: 'models', models });
        };
        (
          globalThis as unknown as {
            __failOptionsModelRequest?: (
              index: number,
              failure?: Record<string, unknown> | null,
            ) => void;
          }
        ).__failOptionsModelRequest = (index, failure) => {
          const request = modelRequests[index];
          if (request === undefined) {
            throw new Error(`options model request ${index} is not pending`);
          }
          request.resolve({
            type: 'failure',
            failure: failure ?? {
              concept: 'model-list',
              subject: { provider: request.provider },
              cause: { source: 'provider', code: 'provider' },
            },
          });
        };
        runtime.sendMessage = async (message: unknown) => {
          const type =
            typeof message === 'object' && message !== null && 'type' in message
              ? String((message as { type?: unknown }).type)
              : '';
          workerRequests.push(type);
          if (type === 'listModels' && config.gateWorkerModels) {
            const provider = (message as { provider?: unknown }).provider;
            return new Promise((resolve) => {
              modelRequests.push({ provider: String(provider), resolve });
            });
          }
          if (type === 'readCatalog' && config.gateCatalogReads) {
            const site = String((message as { site?: unknown }).site ?? '');
            const workId = String((message as { workId?: unknown }).workId ?? '');
            const reply = await original(message);
            return new Promise((resolve) => {
              catalogRequests.push({ site, workId, release: () => resolve(reply) });
            });
          }
          return original(message);
        };
      },
      {
        gateWorkerModels: options.gateWorkerModels === true,
        gateCatalogReads: options.gateCatalogReads === true,
      },
    );
  }
  await page.goto(`${url.protocol}//${url.host}/options.html${options.hash ?? ''}`);
  return page;
}

/** Releases the worker messages the options page holds, for the loading state. */
export async function releaseWorkerReplies(page: Page): Promise<void> {
  await page.evaluate(() => {
    const release = (globalThis as unknown as { __releaseWorkerReplies?: () => void })
      .__releaseWorkerReplies;
    if (release === undefined) {
      throw new Error('worker reply gate is not installed');
    }
    release();
  });
}

/** The worker request types the options page sent. */
export async function optionsWorkerRequests(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const read = (globalThis as unknown as { __optionsWorkerRequests?: () => string[] })
      .__optionsWorkerRequests;
    return read === undefined ? [] : read();
  });
}

/** The providers named by the options page's listModels requests, in order. */
export async function optionsModelRequests(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const read = (globalThis as unknown as { __optionsModelRequests?: () => string[] })
      .__optionsModelRequests;
    return read === undefined ? [] : read();
  });
}

/** The work identities named by the options page's readCatalog requests, in order. */
export async function optionsCatalogRequests(
  page: Page,
): Promise<Array<{ site: string; workId: string }>> {
  return page.evaluate(() => {
    const read = (
      globalThis as unknown as {
        __optionsCatalogRequests?: () => Array<{ site: string; workId: string }>;
      }
    ).__optionsCatalogRequests;
    return read === undefined ? [] : read();
  });
}

/** Releases one held options readCatalog reply and waits for its microtasks. */
export async function releaseOptionsCatalogRequest(page: Page, index: number): Promise<void> {
  await page.evaluate(async (at) => {
    const release = (
      globalThis as unknown as {
        __releaseOptionsCatalogRequest?: (index: number) => void;
      }
    ).__releaseOptionsCatalogRequest;
    if (release === undefined) {
      throw new Error('options catalog gate is not installed');
    }
    release(at);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }, index);
}

/** Resolves one held options listModels request with these models. */
export async function resolveOptionsModelRequest(
  page: Page,
  index: number,
  models: string[],
): Promise<void> {
  await page.evaluate(
    ({ index, models }) => {
      const resolve = (
        globalThis as unknown as {
          __resolveOptionsModelRequest?: (index: number, models: string[]) => void;
        }
      ).__resolveOptionsModelRequest;
      if (resolve === undefined) {
        throw new Error('options model gate is not installed');
      }
      resolve(index, models);
    },
    { index, models },
  );
}

/** Fails one held options listModels request with a model-list provider failure. */
export async function failOptionsModelRequest(
  page: Page,
  index: number,
  failure?: Record<string, unknown>,
): Promise<void> {
  await page.evaluate(
    ({ index, failure }) => {
      const fail = (
        globalThis as unknown as {
          __failOptionsModelRequest?: (
            index: number,
            failure?: Record<string, unknown> | null,
          ) => void;
        }
      ).__failOptionsModelRequest;
      if (fail === undefined) {
        throw new Error('options model gate is not installed');
      }
      fail(index, failure);
    },
    { index, failure: failure ?? null },
  );
}
