import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  installProviderMock,
  kakuyomuEpisodeHtml,
  openEpisode,
  openPopup,
  type ProviderCall,
  type ProviderReply,
  providerCalls,
  releaseProviderGate,
  seedStorage,
  sendToTab,
  tabIdOf,
  waitForProviderCalls,
} from './harness';

const kakuyomuFixture = fileURLToPath(new URL('./fixtures/kakuyomu-episode.html', import.meta.url));
const kakuyomuUrl = 'https://kakuyomu.jp/works/1/episodes/2';
const narouFixture = fileURLToPath(new URL('./fixtures/narou-episode.html', import.meta.url));
const narouUrl = 'https://ncode.syosetu.com/n1234ab/1/';
const apiKey = 'sk-test-0123456789';

/** 5 long paragraphs: 3 in the first batch, 2 in the second. */
const longEpisodeHtml = kakuyomuEpisodeHtml([0, 1, 2, 3, 4].map(() => 'あ'.repeat(500)));

/** Seeds a key and a model. */
async function seedKeyAndModel(context: BrowserContext): Promise<void> {
  await seedStorage(context, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-go', model: 'mock-model' },
      defaultStyle: null,
    },
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
}

/** Opens the episode, starts a run with these replies, and returns the page and tab. */
async function startEpisode(
  context: BrowserContext,
  options: { replies: ProviderReply[]; html?: string; gate?: boolean },
): Promise<{ page: Page; tabId: number }> {
  await seedKeyAndModel(context);
  await installProviderMock(context, {
    replies: options.replies,
    gate: options.gate === true,
  });
  const page = await openEpisode(context, {
    url: kakuyomuUrl,
    html: options.html ?? readFileSync(kakuyomuFixture, 'utf8'),
  });
  const tabId = await tabIdOf(context, kakuyomuUrl);
  await sendToTab(context, tabId, { type: 'startRun' });
  return { page, tabId };
}

/** The part of a session-state reply this spec reads. */
interface SessionStateReply {
  state: { phase: string };
}

/** Reads the session state of the episode tab. */
async function sessionState(context: BrowserContext, tabId: number): Promise<SessionStateReply> {
  return (await sendToTab(context, tabId, { type: 'readSessionState' })) as SessionStateReply;
}

/** Waits until the run is no longer in flight, so the popup reads the final state. */
async function settled(context: BrowserContext, tabId: number): Promise<void> {
  await expect.poll(async () => (await sessionState(context, tabId)).state.phase).toBe('idle');
}

/** The translation requests recorded so far. */
async function translationCalls(context: BrowserContext): Promise<ProviderCall[]> {
  return (await providerCalls(context)).filter((call) => call.url.endsWith('/chat/completions'));
}

/** The last user message of one provider request. */
function lastUserMessage(call: ProviderCall | undefined): string {
  if (call?.body === null || call?.body === undefined) {
    throw new Error('missing provider request body');
  }
  const body = JSON.parse(call.body) as { messages: Array<{ role: string; content: string }> };
  return [...body.messages].reverse().find((message) => message.role === 'user')?.content ?? '';
}

// FR-TRANS-05, TR-16, TR-17: a reply missing one paragraph ID gets one follow-up
// appended to the same conversation that names only that ID, and the paragraph is injected.
test('TestFollowUpMissing_BatchMissingParagraphID_Replied_OnlyMissingIDRequested', async ({
  extensionContext,
}) => {
  const { page } = await startEpisode(extensionContext, {
    replies: [{ kind: 'translateExcept', missingIds: ['2:body:1'] }, { kind: 'translate' }],
  });

  await expect(page.locator('.bunkodeck-translation')).toHaveCount(4);
  await expect(page.getByText('譯文：2:body:1')).toBeVisible();
  const calls = await translationCalls(extensionContext);
  expect(calls).toHaveLength(2);
  const followUp = lastUserMessage(calls[1]);
  expect(followUp).toMatch(/\b2:body:1\b/);
  expect(followUp).not.toMatch(/\b2:body:0\b/);
  expect(followUp).not.toMatch(/\b2:body:2\b/);
  const firstMessages = JSON.parse(calls[0]?.body ?? '{}').messages as Array<{
    role: string;
    content: string;
  }>;
  const secondMessages = JSON.parse(calls[1]?.body ?? '{}').messages as Array<{
    role: string;
    content: string;
  }>;
  expect(secondMessages.slice(0, firstMessages.length)).toEqual(firstMessages);
  expect(secondMessages.length).toBeGreaterThan(firstMessages.length);
});

// FR-TRANS-05, FR-TRANS-10, TR-16, TR-17, TR-138: a reply missing the title ID gets one
// follow-up naming only the title ID, and the title is injected after its source.
test('TestFollowUpMissing_BatchMissingTitleID_Replied_OnlyTitleIDRequested', async ({
  extensionContext,
}) => {
  const { page } = await startEpisode(extensionContext, {
    replies: [{ kind: 'translateExcept', missingIds: ['2:title'] }, { kind: 'translate' }],
  });

  await expect(page.locator('.bunkodeck-translation')).toHaveCount(4);
  const titleBlock = page.locator('.widget-episodeHeader .bunkodeck-translation');
  await expect(titleBlock).toHaveText('譯文：2:title');
  const calls = await translationCalls(extensionContext);
  expect(calls).toHaveLength(2);
  const followUp = lastUserMessage(calls[1]);
  expect(followUp).toContain('2:title');
  expect(followUp).not.toContain('2:body:0');
  expect(followUp).not.toContain('2:body:1');
  expect(followUp).not.toContain('2:body:2');
});

// FR-TRANS-05, TR-16, TR-17: a Narou reply missing the preface section ID gets one follow-up naming only it.
test('TestFollowUpMissing_BatchMissingPrefaceID_Replied_OnlyMissingIDRequested', async ({
  extensionContext,
}) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, {
    replies: [{ kind: 'translateExcept', missingIds: ['1:preface:0'] }, { kind: 'translate' }],
  });
  const page = await openEpisode(extensionContext, {
    url: narouUrl,
    html: readFileSync(narouFixture, 'utf8'),
  });
  const tabId = await tabIdOf(extensionContext, narouUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });

  await expect(page.locator('.bunkodeck-translation')).toHaveCount(6);
  await expect(page.locator('.p-novel__text--preface p + .bunkodeck-translation')).toHaveText(
    '譯文：1:preface:0',
  );
  const calls = await translationCalls(extensionContext);
  expect(calls).toHaveLength(2);
  const followUp = lastUserMessage(calls[1]);
  expect(followUp).toContain('1:preface:0');
  expect(followUp).not.toContain('1:body:0');
  expect(followUp).not.toContain('1:afterword:0');
});

// FR-ERR-02, FR-ERR-03, TR-20, TR-43, TR-60, TR-83, TR-103, TR-138, UI-06; C-28: a refused Narou section batch marks title, preface, body and afterword.
test('TestTranslateBatch_NarouSectionsRefused_Stopped_MarkedSectionItems', async ({
  extensionContext,
}) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'refuse' }] });
  const page = await openEpisode(extensionContext, {
    url: narouUrl,
    html: readFileSync(narouFixture, 'utf8'),
  });
  const tabId = await tabIdOf(extensionContext, narouUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });

  await expect(page.locator('.bunkodeck-refused')).toHaveCount(6);
  await expect(page.locator('.p-novel__text--preface p + .bunkodeck-refused')).toHaveText(
    '此段無法翻譯。',
  );
  await expect(page.locator('.p-novel__text--afterword p + .bunkodeck-refused')).toHaveText(
    '此段無法翻譯。',
  );
  await settled(extensionContext, tabId);
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('此段無法翻譯。')).toBeVisible();
});

// FR-ERR-02, FR-ERR-03, TR-20, TR-43, TR-60, TR-83, TR-138, UI-06, UI-08; C-28: a refused batch is marked
// item by item, the run stops and cancels the sibling, and the popup summarises the refusal.
test('TestTranslateBatch_FirstBatchRefused_Stopped_MarkedAndSummarized', async ({
  extensionContext,
}) => {
  const { page, tabId } = await startEpisode(extensionContext, {
    html: longEpisodeHtml,
    replies: [{ kind: 'refuse' }],
    gate: true,
  });
  await waitForProviderCalls(extensionContext, 2);
  await releaseProviderGate(extensionContext);

  await expect(page.locator('.bunkodeck-refused')).toHaveCount(4);
  await expect(page.locator('.widget-episodeHeader .bunkodeck-refused')).toHaveText(
    '此段無法翻譯。',
  );
  await expect(page.locator('.widget-episodeHeader .bunkodeck-refused')).toHaveClass(
    /bunkodeck-title/,
  );
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(0);
  await settled(extensionContext, tabId);
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('此段無法翻譯。')).toBeVisible();
});

const refusedTitleCases: Array<[string, string]> = [
  [
    'Blank',
    kakuyomuEpisodeHtml(['一番目', '二番目', '三番目']).replace('<h1>第一話</h1>', '<h1>   </h1>'),
  ],
  ['Absent', kakuyomuEpisodeHtml(['一番目', '二番目', '三番目']).replace('<h1>第一話</h1>', '')],
];

for (const [caseName, html] of refusedTitleCases) {
  // FR-ERR-02, FR-ERR-03, TR-103, TR-48, TR-60, TR-83, TR-110, TR-138, UI-06, UI-37; C-28: a refused blank
  // or absent title keeps its refusal ID and popup summary but injects no body-end marker.
  test(`TestTranslateBatch_${caseName}TitleRefused_Started_NoBodyEndMarker`, async ({
    extensionContext,
  }) => {
    const { page, tabId } = await startEpisode(extensionContext, {
      html,
      replies: [{ kind: 'refuse' }],
    });
    await waitForProviderCalls(extensionContext, 1);
    await settled(extensionContext, tabId);
    await expect(page.locator('.bunkodeck-refused')).toHaveCount(3);
    await expect(page.locator('.widget-episodeBody .bunkodeck-refused')).toHaveCount(3);
    await expect(page.locator('.widget-episodeHeader .bunkodeck-refused')).toHaveCount(0);
    await expect(page.locator('.bunkodeck-translation')).toHaveCount(0);
    const reply = (await sendToTab(extensionContext, tabId, {
      type: 'readSessionState',
    })) as { state: { refusedItemIds: string[] } };
    expect(reply.state.refusedItemIds).toContain('2:title');
    const popup = await openPopup(extensionContext, { target: page });
    await expect(popup.getByText('此段無法翻譯。')).toBeVisible();
  });
}

// FR-ERR-01, TR-20, UI-08, UI-14; C-13: an invalid key is not retried, keeps the Japanese text, and shows C-13.
test('TestTranslateBatch_InvalidKey_Rejected_KeyMessageShown', async ({ extensionContext }) => {
  const { page, tabId } = await startEpisode(extensionContext, {
    replies: [{ kind: 'status', status: 401 }],
  });

  await waitForProviderCalls(extensionContext, 1);
  await settled(extensionContext, tabId);
  expect(await translationCalls(extensionContext)).toHaveLength(1);
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(0);
  await expect(page.locator('.widget-episodeBody p')).toHaveCount(3);
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByRole('alert')).toHaveText('API 金鑰無效。');
});

// FR-ERR-01, FR-TRANS-09, TR-18, TR-20, UI-08; C-12: a persistent provider error is
// retried 3 times in all, then reported as C-12.
test('TestTranslateBatch_ProviderError_Retried_CappedAtThreeAttempts', async ({
  extensionContext,
}) => {
  const { page, tabId } = await startEpisode(extensionContext, {
    replies: [{ kind: 'status', status: 500 }],
  });

  await waitForProviderCalls(extensionContext, 3);
  await settled(extensionContext, tabId);
  expect(await translationCalls(extensionContext)).toHaveLength(3);
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(0);
  await expect(page.locator('.widget-episodeBody p')).toHaveCount(3);
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByRole('alert')).toHaveText('翻譯失敗，請稍後再試。', { timeout: 15_000 });
});

// FR-TRANS-01, FR-TRANS-06, TR-18, TR-20: a rate limit with Retry-After is retried and the run completes.
test('TestTranslateBatch_RateLimitThenSuccess_Retried_Completed', async ({ extensionContext }) => {
  const { page, tabId } = await startEpisode(extensionContext, {
    replies: [{ kind: 'status', status: 429, retryAfterSeconds: 0 }, { kind: 'translate' }],
  });

  await expect(page.locator('.bunkodeck-translation')).toHaveCount(4);
  await settled(extensionContext, tabId);
  expect(await translationCalls(extensionContext)).toHaveLength(2);
});

// FR-TRANS-09, TR-18, TR-20, UI-08; C-14: an exhausted rate limit is reported as C-14.
test('TestTranslateBatch_RateLimitExhausted_Rejected_RequestLimitShown', async ({
  extensionContext,
}) => {
  const { page, tabId } = await startEpisode(extensionContext, {
    replies: [{ kind: 'status', status: 429, retryAfterSeconds: 0 }],
  });

  await waitForProviderCalls(extensionContext, 3);
  await settled(extensionContext, tabId);
  expect(await translationCalls(extensionContext)).toHaveLength(3);
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(0);
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByRole('alert')).toHaveText('已達請求上限，請稍後再試。');
});
