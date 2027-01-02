import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  installProviderMock,
  kakuyomuEpisodeHtml,
  type MockModel,
  openEpisode,
  openPopup,
  providerCalls,
  seedStorage,
  sendToTab,
  tabIdOf,
} from './harness';

const kakuyomuUrl = 'https://kakuyomu.jp/works/1/episodes/2';
const apiKey = 'sk-test-0123456789';
const episodeHtml = kakuyomuEpisodeHtml(['第一段。', '第二段。']);

/** Seeds a key and a model, then opens the episode. */
async function openWith(context: BrowserContext, model: string): Promise<Page> {
  await seedStorage(context, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-go', model },
      defaultStyle: null,
    },
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  return openEpisode(context, { url: kakuyomuUrl, html: episodeHtml });
}

/** Starts a run and waits for the title and both paragraphs. */
async function run(context: BrowserContext, page: Page): Promise<void> {
  const tabId = await tabIdOf(context, kakuyomuUrl);
  await sendToTab(context, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(3);
}

/** The first request with a body, which is the translation call. */
async function translationCall(context: BrowserContext) {
  const calls = await providerCalls(context);
  return calls.find((call) => call.body !== null);
}

const familyCases: Array<[string, MockModel, string]> = [
  [
    'Messages',
    { id: 'family-model', api: { messages: {} } },
    'https://opencode.ai/inference/go/anthropic/v1/messages',
  ],
  [
    'Responses',
    { id: 'family-model', api: { responses: {} } },
    'https://opencode.ai/inference/go/openai/v1/responses',
  ],
  [
    'Google',
    { id: 'family-model', api: { 'generate-content': {} } },
    'https://opencode.ai/inference/go/google/v1beta/models/family-model:generateContent',
  ],
];

// FR-TRANS-01, TR-112: a model of any listed family translates through its endpoint and is injected.
for (const [name, model, url] of familyCases) {
  test(`TestRunEpisode_${name}Family_Started_InjectsTranslation`, async ({ extensionContext }) => {
    await installProviderMock(extensionContext, {
      replies: [{ kind: 'translate' }],
      models: [model],
    });
    const page = await openWith(extensionContext, 'family-model');
    await run(extensionContext, page);
    expect((await translationCall(extensionContext))?.url).toBe(url);
  });
}

// FR-TRANS-01, TR-112: a Go request names its conversation as the session without a follow-up suffix.
test('TestRunEpisode_GoModel_Started_SendsSessionHeader', async ({ extensionContext }) => {
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openWith(extensionContext, 'mock-model');
  await run(extensionContext, page);
  const session = (await translationCall(extensionContext))?.headers['x-opencode-session'];
  expect(session).toBeTruthy();
  expect(session).not.toMatch(/:f\d+$/);
});

// FR-TRANS-01, FR-KEY-01, TR-114: a Vercel model translates through the AI Gateway endpoint and is injected.
test('TestRunEpisode_VercelProvider_Started_UsesGatewayEndpoint', async ({ extensionContext }) => {
  const vercelKey = 'sk-vercel-0123456789';
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'vercel', model: 'vercel-model' },
      defaultStyle: null,
    },
    'key:vercel': vercelKey,
    'keyHint:vercel': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, { url: kakuyomuUrl, html: episodeHtml });
  await run(extensionContext, page);
  const call = await translationCall(extensionContext);
  expect(call?.url).toBe('https://ai-gateway.vercel.sh/v4/ai/language-model');
  expect(call?.headers.authorization).toBe(`Bearer ${vercelKey}`);
  expect(call?.headers['ai-language-model-id']).toBe('vercel-model');
  const body = JSON.parse(call?.body ?? '{}') as Record<string, unknown>;
  expect(body).toHaveProperty('prompt');
});

// FR-ERR-02, FR-ERR-03, TR-20, TR-60: a Vercel Gateway content-filter refusal marks the batch items and stops.
test('TestRunEpisode_VercelRefusal_Started_MarksRefused', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'vercel', model: 'vercel-model' },
      defaultStyle: null,
    },
    'key:vercel': 'sk-vercel-0123456789',
    'keyHint:vercel': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'refuse' }] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    html: kakuyomuEpisodeHtml(['第一段。']),
  });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-refused')).toHaveCount(2);
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(0);
  await expect
    .poll(async () => {
      const state = (await sendToTab(extensionContext, tabId, { type: 'readSessionState' })) as {
        state: { phase: string };
      };
      return state.state.phase;
    })
    .toBe('idle');
  expect((await translationCall(extensionContext))?.url).toBe(
    'https://ai-gateway.vercel.sh/v4/ai/language-model',
  );
});

// FR-ERR-01, TR-20, UI-08; C-13: a Vercel Gateway 401 maps to an invalid key and shows C-13.
test('TestRunEpisode_VercelInvalidKey_Started_StopsWithC13', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'vercel', model: 'vercel-model' },
      defaultStyle: null,
    },
    'key:vercel': 'sk-vercel-0123456789',
    'keyHint:vercel': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, {
    replies: [{ kind: 'status', status: 401 }],
  });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    html: kakuyomuEpisodeHtml(['第一段。']),
  });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect
    .poll(async () => {
      const state = (await sendToTab(extensionContext, tabId, { type: 'readSessionState' })) as {
        state: { phase: string };
      };
      return state.state.phase;
    })
    .toBe('idle');
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(0);
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByRole('alert')).toHaveText('API 金鑰無效。');
  expect((await translationCall(extensionContext))?.url).toBe(
    'https://ai-gateway.vercel.sh/v4/ai/language-model',
  );
});
