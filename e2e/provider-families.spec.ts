import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  installProviderMock,
  kakuyomuEpisodeHtml,
  type MockModel,
  openEpisode,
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

/** Starts a run and waits for both paragraphs. */
async function run(context: BrowserContext, page: Page): Promise<void> {
  const tabId = await tabIdOf(context, kakuyomuUrl);
  await sendToTab(context, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(2);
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

// FR-TRANS-01, TR-19: a model of any listed family translates through its endpoint and is injected.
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

// FR-TRANS-01, TR-19: a Go request names its conversation as the session without a follow-up suffix.
test('TestRunEpisode_GoModel_Started_SendsSessionHeader', async ({ extensionContext }) => {
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openWith(extensionContext, 'mock-model');
  await run(extensionContext, page);
  const session = (await translationCall(extensionContext))?.headers['x-opencode-session'];
  expect(session).toBeTruthy();
  expect(session).not.toMatch(/:f\d+$/);
});
