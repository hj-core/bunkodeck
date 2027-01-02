import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test, workerOf } from './fixtures';
import {
  captureConsole,
  captureNetwork,
  installProviderMock,
  type ProviderCall,
  providerCalls,
  readStorage,
  seedStorage,
  sendToTab,
  tabIdOf,
  workerConsole,
} from './harness';

const kakuyomuFixture = fileURLToPath(new URL('./fixtures/kakuyomu-episode.html', import.meta.url));
const kakuyomuUrl = 'https://kakuyomu.jp/works/1/episodes/2';
const narouFixture = fileURLToPath(new URL('./fixtures/narou-episode.html', import.meta.url));
const narouUrl = 'https://ncode.syosetu.com/n1234ab/1/';
const sourceParagraph = 'これはテストの段落です。';
const apiKey = 'sk-secret-privacy-9876';
const outputPath = fileURLToPath(new URL('../.output/chrome-mv3', import.meta.url));

/** The endpoints and APIs no analytics or telemetry may use. */
const ANALYTICS_MARKERS = [
  'google-analytics.com',
  'googletagmanager.com',
  'sentry.io',
  'posthog.com',
  'segment.io',
  'mixpanel.com',
  'amplitude.com',
  'sendBeacon',
];

/** The analytics endpoint pattern, for URLs and console lines. */
const ANALYTICS_PATTERN = /analytics|telemetry|sentry|posthog|segment|mixpanel|amplitude/;

/** Seeds a key, its hint and a model. */
async function seedKeyAndModel(context: BrowserContext): Promise<void> {
  await seedStorage(context, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-go', model: 'mock-model' },
      defaultStyle: null,
    },
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '9876' },
  });
}

/** The translation requests recorded so far. */
async function translationCalls(context: BrowserContext): Promise<ProviderCall[]> {
  return (await providerCalls(context)).filter((call) => call.url.endsWith('/chat/completions'));
}

/** Runs the episode to completion and returns its page, tab and console output. */
async function runEpisode(
  context: BrowserContext,
): Promise<{ page: Page; tabId: number; consoleLines: string[] }> {
  await seedKeyAndModel(context);
  await installProviderMock(context, { replies: [{ kind: 'translate' }] });
  const page = await context.newPage();
  const consoleLines = captureConsole(page);
  await page.route(kakuyomuUrl, (route) =>
    route.fulfill({ path: kakuyomuFixture, contentType: 'text/html' }),
  );
  await page.goto(kakuyomuUrl);
  await page.locator('.bunkodeck').waitFor({ state: 'attached' });
  const tabId = await tabIdOf(context, kakuyomuUrl);
  await sendToTab(context, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(4);
  await expect
    .poll(async () => {
      const state = (await sendToTab(context, tabId, { type: 'readSessionState' })) as {
        state: { phase: string };
      };
      return state.state.phase;
    })
    .toBe('idle');
  return { page, tabId, consoleLines };
}

/** Every built script, page and the manifest, joined, for the static analytics check. */
function builtBundle(): string {
  return readdirSync(outputPath, { recursive: true })
    .filter((file) => /\.(js|html|json)$/.test(String(file)))
    .map((file) => readFileSync(`${outputPath}/${String(file)}`, 'utf8'))
    .join('\n');
}

// FR-CACHE-07, TR-28, TR-32, TR-130, NFR-PRIV-01, NFR-PRIV-04, NFR-ETH-03: a run sends the novel text only to the selected
// provider, no other host is contacted, and a stored hit sends no translation request.
test('TestPrivacy_TranslationRun_Started_OnlyProviderContacted', async ({ extensionContext }) => {
  const network = captureNetwork(extensionContext);
  const { page } = await runEpisode(extensionContext);

  const calls = await providerCalls(extensionContext);
  expect(calls.length).toBeGreaterThan(0);
  for (const call of calls) {
    expect(call.url).toMatch(/^https:\/\/opencode\.ai\//);
  }
  const runCalls = await translationCalls(extensionContext);
  expect(runCalls[0]?.body).toContain(sourceParagraph);
  expect(runCalls[0]?.body).toContain('第一話');
  for (const call of runCalls) {
    expect(call.body ?? '').not.toContain('作品名');
  }
  for (const url of network.urls) {
    expect(url.startsWith('https://kakuyomu.jp/')).toBe(true);
  }

  await page.reload();
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(4);
  for (const url of network.urls) {
    expect(url.startsWith('https://kakuyomu.jp/')).toBe(true);
  }
  expect((await providerCalls(extensionContext)).length).toBe(calls.length);
});

// FR-TRANS-02, TR-09, TR-103, TR-104, TR-35, TR-130, NFR-PRIV-01, NFR-PRIV-02, NFR-PRIV-04: a Narou run sends preface and afterword text only to the configured provider.
test('TestPrivacy_NarouSections_Started_OnlyProviderContacted', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await extensionContext.newPage();
  const network = captureNetwork(extensionContext);
  await page.route(narouUrl, (route) =>
    route.fulfill({ path: narouFixture, contentType: 'text/html' }),
  );
  await page.goto(narouUrl);
  await expect(page.locator('.bunkodeck')).toBeAttached();
  const tabId = await tabIdOf(extensionContext, narouUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(6);
  await expect
    .poll(async () => {
      const state = (await sendToTab(extensionContext, tabId, { type: 'readSessionState' })) as {
        state: { phase: string };
      };
      return state.state.phase;
    })
    .toBe('idle');

  const calls = await translationCalls(extensionContext);
  expect(calls.length).toBeGreaterThan(0);
  const body = calls.map((call) => call.body ?? '').join('\n');
  expect(body).toContain('これは前書きです。');
  expect(body).toContain('これは後書きです。');
  for (const call of calls) {
    expect(call.url).toMatch(/^https:\/\/opencode\.ai\//);
    expect(call.body ?? '').not.toContain(apiKey);
  }
  for (const url of network.urls) {
    expect(
      url.startsWith('https://ncode.syosetu.com/') || url.startsWith('https://opencode.ai/'),
    ).toBe(true);
  }
});

// FR-KEY-02, TR-24, TR-35, UI-36, NFR-PRIV-02, NFR-PRIV-05: the key reaches only the provider
// Authorization header and the interface shows only its masked hint; it is in no other
// record, body, export, translation or log, and no log carries the novel text.
test('TestPrivacy_TranslationRun_Started_KeyOnlyInHeaderAndMaskedHint', async ({
  extensionContext,
}) => {
  const { page, tabId, consoleLines } = await runEpisode(extensionContext);

  for (const call of await translationCalls(extensionContext)) {
    expect(call.headers.authorization).toBe(`Bearer ${apiKey}`);
    expect(call.url).not.toContain(apiKey);
    for (const [name, value] of Object.entries(call.headers)) {
      if (name !== 'authorization') {
        expect(value).not.toContain(apiKey);
      }
    }
    expect(call.body ?? '').not.toContain(apiKey);
  }
  const stored = await readStorage(extensionContext);
  expect(stored['key:opencode']).toBe(apiKey);
  for (const [key, value] of Object.entries(stored)) {
    if (key === 'key:opencode') {
      continue;
    }
    expect(JSON.stringify(value)).not.toContain(apiKey);
  }
  for (const block of await page.locator('.bunkodeck-translation').all()) {
    expect(await block.innerText()).not.toContain(apiKey);
  }
  const exported = (await sendToTab(extensionContext, tabId, {
    type: 'exportEpisode',
    format: 'html',
  })) as { file: { text: string } };
  expect(exported.file.text).not.toContain(apiKey);

  // No log carries the key or the novel text; the provider error message shape is
  // asserted by the provider unit tests under TR-35.
  const logs = [...consoleLines, ...(await workerConsole(extensionContext))].join('\n');
  expect(logs).not.toContain(apiKey);
  expect(logs).not.toContain(sourceParagraph);
  expect(logs).not.toContain('第一話');

  const optionsUrl = new URL(workerOf(extensionContext).url());
  const options = await extensionContext.newPage();
  const optionsConsole = captureConsole(options);
  await options.goto(`${optionsUrl.protocol}//${optionsUrl.host}/options.html`);
  await expect(options.getByText('••••••••9876')).toBeVisible();
  await expect(options.getByText(apiKey)).toHaveCount(0);
  expect(optionsConsole.join('\n')).not.toContain(apiKey);
});

// TR-36, NFR-PRIV-03: no analytics or telemetry module is bundled, and no
// analytics endpoint is contacted during a run.
test('TestPrivacy_TranslationRun_Started_NoAnalytics', async ({ extensionContext }) => {
  const bundle = builtBundle();
  for (const marker of ANALYTICS_MARKERS) {
    expect(bundle).not.toContain(marker);
  }

  const network = captureNetwork(extensionContext);
  const { consoleLines } = await runEpisode(extensionContext);
  for (const call of await providerCalls(extensionContext)) {
    expect(call.url).toMatch(/^https:\/\/opencode\.ai\//);
    expect(call.url).not.toMatch(ANALYTICS_PATTERN);
  }
  for (const url of network.urls) {
    expect(url.startsWith('https://kakuyomu.jp/')).toBe(true);
    expect(url).not.toMatch(ANALYTICS_PATTERN);
  }
  expect(consoleLines.join('\n')).not.toMatch(ANALYTICS_PATTERN);
  expect((await workerConsole(extensionContext)).join('\n')).not.toMatch(ANALYTICS_PATTERN);
});

// NFR-ETH-02: the extension pages contain no link to a pirated copy.
test('TestPrivacy_ExtensionPages_Opened_NoExternalLinks', async ({ extensionContext }) => {
  const workerUrl = new URL(workerOf(extensionContext).url());
  for (const path of ['/options.html', '/popup.html']) {
    const page = await extensionContext.newPage();
    await page.goto(`${workerUrl.protocol}//${workerUrl.host}${path}`);
    await expect(page.locator('a[href]')).toHaveCount(0);
    await page.close();
  }
});

// NFR-ETH-03: translations stay in local storage and no shared translation store is contacted.
test('TestPrivacy_TranslationRun_Started_NoSharedStore', async ({ extensionContext }) => {
  const network = captureNetwork(extensionContext);
  const { tabId } = await runEpisode(extensionContext);
  const stored = await readStorage(extensionContext);
  expect(Object.keys(stored).some((key) => key.startsWith('translation:'))).toBe(true);
  for (const url of network.urls) {
    expect(url.startsWith('https://kakuyomu.jp/') || url.startsWith('https://opencode.ai/')).toBe(
      true,
    );
  }
  const reply = await sendToTab(extensionContext, tabId, { type: 'readSessionState' });
  expect(reply).toMatchObject({ type: 'sessionState', state: { hasStoredTranslation: true } });
});

// FR-KEY-01, FR-KEY-02, NFR-PRIV-01, NFR-PRIV-02, NFR-PRIV-04, NFR-PRIV-05, TR-19, TR-24, TR-35, TR-67, TR-114, TR-130:
// a Vercel run sends text and its key only to the Gateway host and auth header, leaves no
// key or novel text in logs, exports or page, masks the options hint, and never contacts
// another saved provider's host.
test('TestPrivacy_VercelTranslationRun_Started_OnlyVercelHostContacted', async ({
  extensionContext,
}) => {
  const vercelKey = 'sk-vercel-privacy-4321';
  const opencodeKey = 'sk-opencode-unused-1111';
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'vercel', model: 'vercel-model' },
      defaultStyle: null,
    },
    'key:vercel': vercelKey,
    'keyHint:vercel': { version: 1, present: true, last4: '4321' },
    'key:opencode': opencodeKey,
    'keyHint:opencode': { version: 1, present: true, last4: '1111' },
  });
  const models = [{ id: 'vercel-model', type: 'language', modalities: { output: ['text'] } }];
  await installProviderMock(extensionContext, {
    replies: [{ kind: 'translate' }],
    models,
  });
  const optionsUrl = new URL(workerOf(extensionContext).url());
  const options = await extensionContext.newPage();
  const optionsConsole = captureConsole(options);
  await options.goto(`${optionsUrl.protocol}//${optionsUrl.host}/options.html`);
  await expect(options.getByText('••••••••4321')).toBeVisible();
  await expect(options.getByText(vercelKey)).toHaveCount(0);
  expect(optionsConsole.join('\n')).not.toContain(vercelKey);
  await options.close();

  await installProviderMock(extensionContext, {
    replies: [{ kind: 'translate' }],
    models,
  });
  const page = await extensionContext.newPage();
  const consoleLines = captureConsole(page);
  const pageUrls: string[] = [];
  page.on('request', (request) => pageUrls.push(request.url()));
  await page.route(kakuyomuUrl, (route) =>
    route.fulfill({ path: kakuyomuFixture, contentType: 'text/html' }),
  );
  await page.goto(kakuyomuUrl);
  await page.locator('.bunkodeck').waitFor({ state: 'attached' });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(4);
  await expect
    .poll(async () => {
      const state = (await sendToTab(extensionContext, tabId, { type: 'readSessionState' })) as {
        state: { phase: string };
      };
      return state.state.phase;
    })
    .toBe('idle');

  const calls = await providerCalls(extensionContext);
  expect(calls.length).toBeGreaterThan(0);
  for (const call of calls) {
    expect(call.url).toMatch(/^https:\/\/ai-gateway\.vercel\.sh\//);
    expect(call.url).not.toContain('opencode.ai');
  }
  const posts = calls.filter((call) => call.method === 'POST');
  expect(posts.length).toBeGreaterThan(0);
  expect(
    posts.some(
      (call) =>
        call.url === 'https://ai-gateway.vercel.sh/v4/ai/language-model' &&
        (call.body ?? '').includes(sourceParagraph) &&
        (call.body ?? '').includes('第一話'),
    ),
  ).toBe(true);
  for (const call of posts) {
    expect(call.body ?? '').not.toContain('作品名');
  }
  for (const call of posts) {
    expect(call.headers.authorization).toBe(`Bearer ${vercelKey}`);
    expect(call.url).not.toContain(vercelKey);
    expect(call.body ?? '').not.toContain(vercelKey);
    expect(call.body ?? '').not.toContain(opencodeKey);
    for (const [name, value] of Object.entries(call.headers)) {
      if (name !== 'authorization') {
        expect(value).not.toContain(vercelKey);
      }
    }
  }
  for (const url of pageUrls) {
    expect(url.startsWith('https://kakuyomu.jp/')).toBe(true);
  }
  const stored = await readStorage(extensionContext);
  expect(stored['key:vercel']).toBe(vercelKey);
  expect(stored['key:opencode']).toBe(opencodeKey);
  for (const [key, value] of Object.entries(stored)) {
    if (key === 'key:vercel' || key === 'key:opencode') {
      continue;
    }
    expect(JSON.stringify(value)).not.toContain(vercelKey);
    expect(JSON.stringify(value)).not.toContain(opencodeKey);
  }
  for (const block of await page.locator('.bunkodeck-translation').all()) {
    expect(await block.innerText()).not.toContain(vercelKey);
  }
  const exported = (await sendToTab(extensionContext, tabId, {
    type: 'exportEpisode',
    format: 'html',
  })) as { file: { text: string } };
  expect(exported.file.text).not.toContain(vercelKey);
  expect(exported.file.text).not.toContain(opencodeKey);
  const logs = [...consoleLines, ...(await workerConsole(extensionContext))].join('\n');
  expect(logs).not.toContain(vercelKey);
  expect(logs).not.toContain(opencodeKey);
  expect(logs).not.toContain(sourceParagraph);
});
