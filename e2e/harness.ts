import type { BrowserContext, Page } from '@playwright/test';
import { workerOf } from './fixtures';

/** A request recorded by the provider mock. */
export interface ProviderCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

/** One scripted provider reply. */
export type ProviderReply =
  | { kind: 'translate' }
  | { kind: 'translateExcept'; missingIds: string[] }
  | { kind: 'refuse' }
  | { kind: 'status'; status: number; retryAfterSeconds?: number };

/** One model the mock lists: an ID, or an ID with its metadata. */
export type MockModel =
  | string
  | {
      id: string;
      api?: Record<string, unknown>;
      type?: string;
      modalities?: { output?: string[] };
    };

/** What the provider mock does, declaratively. */
export interface ProviderMockPlan {
  /** One reply per translation call; the last reply repeats. The model list takes none. */
  replies: ProviderReply[];
  /** The models the model list returns. */
  models?: MockModel[];
  /** URL parts whose model list fails with a server error. */
  modelsFailFor?: string[];
  /** Holds every translation reply until the test releases the gate. */
  gate?: boolean;
}

/**
 * Installs the provider mock in the extension service worker: it records every
 * fetch call and its console output, and answers from the plan.
 */
export async function installProviderMock(
  context: BrowserContext,
  plan: ProviderMockPlan,
): Promise<void> {
  await workerOf(context).evaluate(async (config) => {
    interface Call {
      url: string;
      method: string;
      headers: Record<string, string>;
      body: string | null;
    }
    interface Gate {
      permits: number;
      waiters: Array<() => void>;
      acquired: number;
    }
    interface State {
      calls: Call[];
      consoleLines: string[];
      replies: ProviderMockPlan['replies'];
      gate: Gate;
    }
    const state: State = {
      calls: [],
      consoleLines: [],
      replies: [...config.replies],
      gate: { permits: 0, waiters: [], acquired: 0 },
    };
    (globalThis as unknown as { __bunkodeckMock: State }).__bunkodeckMock = state;

    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      const original = console[level].bind(console);
      console[level] = (...args: unknown[]): void => {
        state.consoleLines.push(args.map((arg) => String(arg)).join(' '));
        original(...args);
      };
    }

    interface Requested {
      /** The paragraphs to translate, with their source text; null for a follow-up. */
      paragraphs: Array<{ id: string; text: string | null }>;
    }

    /**
     * The paragraphs a message asks for: the lines after the batch heading, or
     * a follow-up's ID list. The few-shot examples before the heading never count.
     */
    const requested = (message: string): Requested => {
      const heading = message.lastIndexOf('## Paragraphs to translate');
      if (heading >= 0) {
        const paragraphs: Array<{ id: string; text: string | null }> = [];
        const lines = message.slice(heading).split('\n').slice(1);
        for (const line of lines) {
          const match = /^\[([^\]]+)\](?: (.*))?$/.exec(line);
          if (match !== null) {
            paragraphs.push({ id: match[1] ?? '', text: match[2] ?? '' });
          }
        }
        return { paragraphs };
      }
      const followUp = /missing from your reply: ([^.]*)\./.exec(message);
      if (followUp === null) {
        return { paragraphs: [] };
      }
      return {
        paragraphs: (followUp[1] ?? '')
          .split(', ')
          .filter((id) => id !== '')
          .map((id) => ({ id, text: null })),
      };
    };

    /** The next planned reply, with the last one repeating. */
    const nextReply = (): ProviderMockPlan['replies'][number] => {
      if (state.replies.length > 1) {
        const reply = state.replies[0];
        state.replies.shift();
        if (reply !== undefined) {
          return reply;
        }
      }
      return state.replies[0] ?? { kind: 'translate' };
    };

    /** Waits for a gate permit and counts the request as acquired. */
    const acquire = async (signal?: AbortSignal | null): Promise<void> => {
      if (signal?.aborted === true) {
        throw signal.reason ?? new DOMException('Aborted', 'AbortError');
      }
      if (state.gate.permits > 0) {
        state.gate.permits -= 1;
      } else {
        await new Promise<void>((resolve, reject) => {
          const onAbort = (): void => {
            reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
          };
          signal?.addEventListener('abort', onAbort, { once: true });
          state.gate.waiters.push(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
          });
        });
      }
      state.gate.acquired += 1;
    };

    const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', ...headers },
      });

    /** The text of a string content or of text parts. */
    const contentText = (content: unknown): string => {
      if (typeof content === 'string') {
        return content;
      }
      if (!Array.isArray(content)) {
        return '';
      }
      return content
        .map((part) => {
          const text =
            typeof part === 'object' && part !== null
              ? (part as { text?: unknown }).text
              : undefined;
          return typeof text === 'string' ? text : '';
        })
        .join('');
    };

    /** The last user turn's text, in each family's body shape. */
    const lastUserText = (url: string, body: Record<string, unknown>): string => {
      const items = url.includes('/v4/ai/')
        ? body.prompt
        : url.includes('/openai/v1/responses')
          ? body.input
          : url.includes('/google/v1beta/') || url.includes('generativelanguage.googleapis.com')
            ? body.contents
            : body.messages;
      const last = (Array.isArray(items) ? [...items] : [])
        .reverse()
        .find(
          (item) =>
            typeof item === 'object' &&
            item !== null &&
            (item as { role?: unknown }).role === 'user',
        ) as { content?: unknown; parts?: unknown } | undefined;
      return last === undefined ? '' : contentText(last.parts ?? last.content);
    };

    /** The translation envelope of the family the URL names. */
    const translationEnvelope = (
      url: string,
      translations: Array<{ id: string; text: string }>,
    ): unknown => {
      const content = JSON.stringify({ translations });
      if (url.includes('/v4/ai/')) {
        return {
          content: [{ type: 'text', text: content }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage: {
            inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 1, text: 1, reasoning: 0 },
          },
        };
      }
      if (url.includes('generativelanguage.googleapis.com')) {
        return {
          candidates: [
            { content: { parts: [{ text: content }], role: 'model' }, finishReason: 'STOP' },
          ],
          usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
        };
      }
      if (url.includes('/openai/v1/responses')) {
        return {
          id: 'resp_mock',
          object: 'response',
          created_at: 0,
          status: 'completed',
          model: 'mock',
          output: [
            {
              type: 'message',
              id: 'msg_mock',
              status: 'completed',
              role: 'assistant',
              content: [{ type: 'output_text', text: content, annotations: [] }],
            },
          ],
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
        };
      }
      if (url.includes('/anthropic/v1/messages')) {
        return {
          id: 'msg_mock',
          type: 'message',
          role: 'assistant',
          model: 'mock',
          content: [{ type: 'text', text: content }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        };
      }
      if (url.includes('/google/v1beta/')) {
        return {
          candidates: [
            { content: { parts: [{ text: content }], role: 'model' }, finishReason: 'STOP' },
          ],
          usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
        };
      }
      return { choices: [{ message: { content }, finish_reason: 'stop' }] };
    };

    /** The refusal envelope of the family the URL names. */
    const refusalEnvelope = (url: string): unknown => {
      if (url.includes('/v4/ai/')) {
        return {
          content: [],
          finishReason: { unified: 'content-filter', raw: 'content_filter' },
          usage: {
            inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 0, text: 0, reasoning: 0 },
          },
        };
      }
      if (url.includes('generativelanguage.googleapis.com')) {
        return {
          candidates: [{ content: { parts: [] }, finishReason: 'SAFETY' }],
          promptFeedback: { blockReason: 'SAFETY' },
        };
      }
      if (url.includes('/openai/v1/responses')) {
        return {
          id: 'resp_mock',
          object: 'response',
          created_at: 0,
          status: 'incomplete',
          incomplete_details: { reason: 'content_filter' },
          model: 'mock',
          output: [],
          usage: { input_tokens: 1, output_tokens: 0, total_tokens: 1 },
        };
      }
      if (url.includes('/anthropic/v1/messages')) {
        return {
          id: 'msg_mock',
          type: 'message',
          role: 'assistant',
          model: 'mock',
          content: [],
          stop_reason: 'refusal',
          usage: { input_tokens: 1, output_tokens: 0 },
        };
      }
      if (url.includes('/google/v1beta/')) {
        return {
          candidates: [{ content: { parts: [] }, finishReason: 'SAFETY' }],
          promptFeedback: { blockReason: 'SAFETY' },
        };
      }
      return { choices: [{ message: { content: null }, finish_reason: 'content_filter' }] };
    };

    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries((init?.headers ?? {}) as Record<string, string>)) {
        headers[name.toLowerCase()] = String(value);
      }
      state.calls.push({
        url,
        method: init?.method ?? 'GET',
        headers,
        body: typeof init?.body === 'string' ? init.body : null,
      });
      if (
        !/^https:\/\/(opencode\.ai|generativelanguage\.googleapis\.com|ai-gateway\.vercel\.sh)\//.test(
          url,
        )
      ) {
        throw new Error(`unexpected request: ${url}`);
      }
      if (url.endsWith('/v1/models')) {
        if ((config.modelsFailFor ?? []).some((part) => url.includes(part))) {
          return json({}, 500);
        }
        return json({
          data: (config.models ?? ['mock-model']).map((model) =>
            typeof model === 'string' ? { id: model } : model,
          ),
        });
      }
      if (new URL(url).pathname.endsWith('/models')) {
        if ((config.modelsFailFor ?? []).some((part) => url.includes(part))) {
          return json({}, 500);
        }
        return json({
          models: (config.models ?? ['mock-model']).map((model) => ({
            name: `models/${typeof model === 'string' ? model : model.id}`,
            supportedGenerationMethods: ['generateContent'],
          })),
        });
      }
      const reply = nextReply();
      if (config.gate === true) {
        await acquire(init?.signal);
      }
      if (reply.kind === 'status') {
        return json(
          {},
          reply.status,
          reply.retryAfterSeconds === undefined
            ? {}
            : { 'retry-after': String(reply.retryAfterSeconds) },
        );
      }
      if (reply.kind === 'refuse') {
        return json(refusalEnvelope(url));
      }
      const bodyText = init?.body;
      const body =
        typeof bodyText === 'string' ? (JSON.parse(bodyText) as Record<string, unknown>) : {};
      const { paragraphs } = requested(lastUserText(url, body));
      const omitted = reply.kind === 'translateExcept' ? reply.missingIds : [];
      const translations = paragraphs
        .filter((paragraph) => !omitted.includes(paragraph.id))
        .map((paragraph) => ({
          id: paragraph.id,
          // A follow-up has no source text at hand; an empty source paragraph keeps its empty reply.
          text: paragraph.text === '' ? '' : `譯文：${paragraph.id}`,
        }));
      return json(translationEnvelope(url, translations));
    };
  }, plan);
}

/** The provider calls recorded in this context, in order. */
export async function providerCalls(context: BrowserContext): Promise<ProviderCall[]> {
  return workerOf(context).evaluate(() => {
    const mock = (globalThis as unknown as { __bunkodeckMock?: { calls: ProviderCall[] } })
      .__bunkodeckMock;
    return mock?.calls ?? [];
  });
}

/** The console lines recorded in the worker. */
export async function workerConsole(context: BrowserContext): Promise<string[]> {
  return workerOf(context).evaluate(() => {
    const mock = (globalThis as unknown as { __bunkodeckMock?: { consoleLines: string[] } })
      .__bunkodeckMock;
    return mock?.consoleLines ?? [];
  });
}

/** Waits until the provider mock has recorded this many calls. */
export async function waitForProviderCalls(
  context: BrowserContext,
  count: number,
  timeoutMs = 10_000,
): Promise<void> {
  await workerOf(context).evaluate(
    async ({ count, timeoutMs }) => {
      const mock = (globalThis as unknown as { __bunkodeckMock?: { calls: unknown[] } })
        .__bunkodeckMock;
      if (mock === undefined) {
        throw new Error('provider mock is not installed');
      }
      const deadline = Date.now() + timeoutMs;
      while (mock.calls.length < count) {
        if (Date.now() > deadline) {
          throw new Error(`timed out waiting for ${count} provider calls`);
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    },
    { count, timeoutMs },
  );
}

/** Releases requests held by the provider gate, one permit each. */
export async function releaseProviderGate(context: BrowserContext, count = 1): Promise<void> {
  await workerOf(context).evaluate((releases) => {
    const mock = (
      globalThis as unknown as {
        __bunkodeckMock?: { gate?: { permits: number; waiters: Array<() => void> } };
      }
    ).__bunkodeckMock;
    if (mock?.gate === undefined) {
      throw new Error('provider gate is not installed');
    }
    for (let index = 0; index < releases; index += 1) {
      const waiter = mock.gate.waiters.shift();
      if (waiter === undefined) {
        mock.gate.permits += 1;
      } else {
        waiter();
      }
    }
  }, count);
}

/** Waits until the provider gate has let this many requests through. */
export async function waitForGateAcquired(
  context: BrowserContext,
  count: number,
  timeoutMs = 10_000,
): Promise<void> {
  await workerOf(context).evaluate(
    async ({ count, timeoutMs }) => {
      const mock = (globalThis as unknown as { __bunkodeckMock?: { gate?: { acquired: number } } })
        .__bunkodeckMock;
      if (mock?.gate === undefined) {
        throw new Error('provider gate is not installed');
      }
      const deadline = Date.now() + timeoutMs;
      while (mock.gate.acquired < count) {
        if (Date.now() > deadline) {
          throw new Error(`timed out waiting for ${count} gated requests`);
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    },
    { count, timeoutMs },
  );
}

/** Writes records into the extension storage. */
export async function seedStorage(
  context: BrowserContext,
  items: Record<string, unknown>,
): Promise<void> {
  await workerOf(context).evaluate(async (values) => {
    const { chrome } = globalThis as unknown as {
      chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void> } } };
    };
    await chrome.storage.local.set(values);
  }, items);
}

/** Removes records from the extension storage. */
export async function removeStorage(context: BrowserContext, keys: string[]): Promise<void> {
  await workerOf(context).evaluate(async (names) => {
    const { chrome } = globalThis as unknown as {
      chrome: { storage: { local: { remove(keys: string[]): Promise<void> } } };
    };
    await chrome.storage.local.remove(names);
  }, keys);
}

/** Every record in the extension storage. */
export async function readStorage(context: BrowserContext): Promise<Record<string, unknown>> {
  return workerOf(context).evaluate(async () => {
    const { chrome } = globalThis as unknown as {
      chrome: { storage: { local: { get(keys: null): Promise<Record<string, unknown>> } } };
    };
    return chrome.storage.local.get(null);
  });
}

/** The ID of the tab whose URL is this one. */
export async function tabIdOf(context: BrowserContext, url: string): Promise<number> {
  return workerOf(context).evaluate(async (target) => {
    const { chrome } = globalThis as unknown as {
      chrome: { tabs: { query(query: { url: string }): Promise<Array<{ id?: number }>> } };
    };
    const [tab] = await chrome.tabs.query({ url: target });
    if (tab?.id === undefined) {
      throw new Error(`missing tab: ${target}`);
    }
    return tab.id;
  }, url);
}

/** Sends one message to a tab and returns its reply. */
export async function sendToTab(
  context: BrowserContext,
  tabId: number,
  message: unknown,
): Promise<unknown> {
  return workerOf(context).evaluate(
    async (request) => {
      const { chrome } = globalThis as unknown as {
        chrome: {
          tabs: { sendMessage(tabId: number, message: unknown): Promise<unknown> };
        };
      };
      return chrome.tabs.sendMessage(request.tabId, request.message);
    },
    { tabId, message },
  );
}

/** The toolbar badge text of one tab. */
export async function badgeText(context: BrowserContext, tabId: number): Promise<string> {
  return workerOf(context).evaluate(async (id) => {
    const { chrome } = globalThis as unknown as {
      chrome: { action: { getBadgeText(details: { tabId: number }): Promise<string> } };
    };
    return chrome.action.getBadgeText({ tabId: id });
  }, tabId);
}

/** What an episode page serves. */
export type EpisodePageOptions = { url: string } & ({ fixture: string } | { html: string });

/** Opens an episode page from a fixture file or generated HTML. */
export async function openEpisode(
  context: BrowserContext,
  options: EpisodePageOptions,
): Promise<Page> {
  const page = await context.newPage();
  await page.route(options.url, (route) =>
    'html' in options
      ? route.fulfill({ body: options.html, contentType: 'text/html' })
      : route.fulfill({ path: options.fixture, contentType: 'text/html' }),
  );
  await page.goto(options.url);
  await page.locator('.bunkodeck').waitFor({ state: 'attached' });
  return page;
}

/** A Kakuyomu episode page with this body. */
export function kakuyomuEpisodeHtml(paragraphs: string[]): string {
  const body = paragraphs.map((paragraph) => `<p>${paragraph}</p>`).join('\n        ');
  return `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8" />
    <title>測試作品</title>
  </head>
  <body>
    <main>
      <p id="contentMain-header-workTitle">作品名</p>
      <div class="widget-episodeHeader">
        <h1>第一話</h1>
      </div>
      <div class="widget-episodeBody">
        ${body}
      </div>
    </main>
  </body>
</html>`;
}

/** What the popup opener patches or targets. */
export interface PopupOptions {
  /** The page brought to front before the popup opens, so tabs.query resolves it. */
  target?: Page;
  /** A tab descriptor the popup reads instead of the active tab. */
  tab?: { id: number; url?: string };
  /** Holds every tab message until the test releases it, for the loading state. */
  gateTabMessages?: boolean;
  /** Rejects every tab message, for the unreachable state. */
  failTabMessages?: boolean;
  /** Counts the popup's tabs.query calls for the lifetime assertions. */
  trackTabsQuery?: boolean;
  /** Holds listModels worker requests until the test resolves them. */
  gateWorkerModels?: boolean;
  /** Fails the first N listProviders worker requests with a storage failure. */
  listProvidersFailures?: number;
}

/** Opens the popup as an extension page and targets the chosen tab. */
export async function openPopup(
  context: BrowserContext,
  options: PopupOptions = {},
): Promise<Page> {
  const extension = new URL(workerOf(context).url());
  const page = await context.newPage();
  if (
    options.tab !== undefined ||
    options.gateTabMessages === true ||
    options.failTabMessages === true ||
    options.trackTabsQuery === true ||
    options.gateWorkerModels === true ||
    (options.listProvidersFailures ?? 0) > 0
  ) {
    await page.addInitScript(
      (config) => {
        const { chrome } = globalThis as unknown as {
          chrome?: {
            tabs?: {
              query(query: { active?: boolean; currentWindow?: boolean }): Promise<unknown[]>;
              sendMessage(tabId: number, message: unknown): Promise<unknown>;
            };
            runtime?: {
              sendMessage(message: unknown): Promise<unknown>;
            };
          };
        };
        if (chrome?.tabs === undefined) {
          return;
        }
        const tabs = chrome.tabs;
        const queryCalls = { count: 0 };
        (globalThis as unknown as { __popupTabsQueryCalls?: () => number }).__popupTabsQueryCalls =
          () => queryCalls.count;
        const originalQuery = tabs.query.bind(tabs);
        tabs.query = async (query) => {
          queryCalls.count += 1;
          return config.tab !== null ? [config.tab] : originalQuery(query);
        };
        if (config.gated || config.fail) {
          const gate = { open: false, waiters: [] as Array<() => void> };
          (globalThis as unknown as { __releaseTabMessages: () => void }).__releaseTabMessages =
            () => {
              gate.open = true;
              for (const waiter of gate.waiters.splice(0)) {
                waiter();
              }
            };
          const original = tabs.sendMessage.bind(tabs);
          tabs.sendMessage = async (tabId: number, message: unknown) => {
            if (config.gated && !gate.open) {
              await new Promise<void>((resolve) => {
                gate.waiters.push(resolve);
              });
            }
            if (config.fail) {
              throw new Error('no receiver');
            }
            return original(tabId, message);
          };
        }
        if (config.gateWorkerModels || config.listProvidersFailures > 0) {
          const runtime = chrome.runtime;
          if (runtime?.sendMessage === undefined) {
            return;
          }
          const originalSend = runtime.sendMessage.bind(runtime);
          const workerRequests: string[] = [];
          const modelRequests: Array<{
            provider: string;
            resolve(reply: unknown): void;
          }> = [];
          let providerFailuresLeft = config.listProvidersFailures;
          (
            globalThis as unknown as { __popupWorkerRequests?: () => string[] }
          ).__popupWorkerRequests = () => workerRequests.slice();
          (
            globalThis as unknown as { __popupModelRequests?: () => string[] }
          ).__popupModelRequests = () => modelRequests.map((request) => request.provider);
          (
            globalThis as unknown as {
              __resolvePopupModelRequest?: (index: number, models: string[]) => void;
            }
          ).__resolvePopupModelRequest = (index, models) => {
            const request = modelRequests[index];
            if (request === undefined) {
              throw new Error(`model request ${index} is not pending`);
            }
            request.resolve({ type: 'models', models });
          };
          runtime.sendMessage = async (message: unknown) => {
            const type =
              typeof message === 'object' && message !== null && 'type' in message
                ? String((message as { type?: unknown }).type)
                : '';
            workerRequests.push(type);
            if (type === 'listProviders' && providerFailuresLeft > 0) {
              providerFailuresLeft -= 1;
              return {
                type: 'failure',
                failure: {
                  concept: 'storage',
                  cause: {
                    source: 'storage',
                    code: 'unavailable',
                    recordKey: 'storage',
                    detail: null,
                  },
                },
              };
            }
            if (type === 'listModels' && config.gateWorkerModels) {
              const provider = (message as { provider?: unknown }).provider;
              return new Promise((resolve) => {
                modelRequests.push({ provider: String(provider), resolve });
              });
            }
            return originalSend(message);
          };
        }
      },
      {
        tab: options.tab ?? null,
        gated: options.gateTabMessages === true,
        fail: options.failTabMessages === true,
        gateWorkerModels: options.gateWorkerModels === true,
        listProvidersFailures: options.listProvidersFailures ?? 0,
      },
    );
  }
  if (options.target !== undefined) {
    await options.target.bringToFront();
  }
  await page.goto(`${extension.protocol}//${extension.host}/popup.html`);
  return page;
}

/** Releases the tab messages the popup holds, for the loading state. */
export async function releaseTabMessages(page: Page): Promise<void> {
  await page.evaluate(() => {
    const release = (globalThis as unknown as { __releaseTabMessages?: () => void })
      .__releaseTabMessages;
    if (release === undefined) {
      throw new Error('tab message gate is not installed');
    }
    release();
  });
}

/** The number of tabs.query calls the popup made. */
export async function popupTabsQueryCalls(page: Page): Promise<number> {
  return page.evaluate(() => {
    const read = (globalThis as unknown as { __popupTabsQueryCalls?: () => number })
      .__popupTabsQueryCalls;
    return read === undefined ? 0 : read();
  });
}

/** The worker request types the popup sent. */
export async function popupWorkerRequests(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const read = (globalThis as unknown as { __popupWorkerRequests?: () => string[] })
      .__popupWorkerRequests;
    return read === undefined ? [] : read();
  });
}

/** The providers named by the popup's listModels requests, in order. */
export async function popupModelRequests(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const read = (globalThis as unknown as { __popupModelRequests?: () => string[] })
      .__popupModelRequests;
    return read === undefined ? [] : read();
  });
}

/** Resolves one held popup listModels request with these models. */
export async function resolvePopupModelRequest(
  page: Page,
  index: number,
  models: string[],
): Promise<void> {
  await page.evaluate(
    ({ index, models }) => {
      const resolve = (
        globalThis as unknown as {
          __resolvePopupModelRequest?: (index: number, models: string[]) => void;
        }
      ).__resolvePopupModelRequest;
      if (resolve === undefined) {
        throw new Error('popup model gate is not installed');
      }
      resolve(index, models);
    },
    { index, models },
  );
}

/** The requests the pages of a context made. */
export interface NetworkCapture {
  urls: string[];
}

/** Records the page requests and aborts every request no fixture route serves. */
export function captureNetwork(context: BrowserContext): NetworkCapture {
  const capture: NetworkCapture = { urls: [] };
  context.on('request', (request) => capture.urls.push(request.url()));
  void context.route('**/*', (route) => route.abort());
  return capture;
}

/** Records the console lines of one page. */
export function captureConsole(page: Page): string[] {
  const lines: string[] = [];
  page.on('console', (message) => lines.push(message.text()));
  return lines;
}
