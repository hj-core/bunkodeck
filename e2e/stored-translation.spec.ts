import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  badgeText,
  installProviderMock,
  kakuyomuEpisodeHtml,
  openEpisode,
  openPopup,
  type ProviderCall,
  providerCalls,
  readStorage,
  seedStorage,
  sendToTab,
  tabIdOf,
} from './harness';

const kakuyomuUrl = 'https://kakuyomu.jp/works/1/episodes/2';
const translationKey = 'translation:kakuyomu:1:2';
const apiKey = 'sk-test-0123456789';
const episodeHtml = kakuyomuEpisodeHtml(['一番目', '二番目', '三番目']);
const changedHtml = kakuyomuEpisodeHtml(['一番目', '二番目', '三番目', '四番目']);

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

/** The translation requests recorded so far. */
async function translationCalls(context: BrowserContext): Promise<ProviderCall[]> {
  return (await providerCalls(context)).filter((call) => call.url.endsWith('/chat/completions'));
}

/** Waits until the run is no longer in flight. */
async function settled(context: BrowserContext, tabId: number): Promise<void> {
  await expect
    .poll(async () => {
      const state = (await sendToTab(context, tabId, { type: 'readSessionState' })) as {
        state: { phase: string };
      };
      return state.state.phase;
    })
    .toBe('idle');
}

/** Runs the episode once, so its translation is stored, and returns the page and tab. */
async function runAndStore(context: BrowserContext): Promise<{ page: Page; tabId: number }> {
  await seedKeyAndModel(context);
  await installProviderMock(context, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(context, { url: kakuyomuUrl, html: episodeHtml });
  const tabId = await tabIdOf(context, kakuyomuUrl);
  await sendToTab(context, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(3);
  await settled(context, tabId);
  return { page, tabId };
}

/** Serves another episode body on the same URL. */
async function changeSource(page: Page): Promise<void> {
  await page.unroute(kakuyomuUrl);
  await page.route(kakuyomuUrl, (route) =>
    route.fulfill({ body: changedHtml, contentType: 'text/html' }),
  );
}

// FR-CACHE-01, TR-28, UI-08; C-17: reopening an episode injects its stored translation with no request.
test('TestInjectStored_StoredTranslation_Reopened_InjectedWithoutRequest', async ({
  extensionContext,
}) => {
  const { page } = await runAndStore(extensionContext);
  const calls = (await translationCalls(extensionContext)).length;

  await page.reload();
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(3);
  await expect(page.locator('.bunkodeck-translation').first()).toHaveText('譯文：2:0');
  expect((await translationCalls(extensionContext)).length).toBe(calls);

  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('翻譯進度 3/3')).toBeVisible();
});

// FR-CACHE-02, TR-28, TR-45, TR-74, UI-08, UI-10, UI-35; C-36: a changed source keeps the stored translation and marks it stale.
test('TestInjectStored_ChangedSource_Reopened_StaleHintAndBadge', async ({ extensionContext }) => {
  const { page, tabId } = await runAndStore(extensionContext);
  await changeSource(page);

  await page.reload();
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(3);
  await expect.poll(() => badgeText(extensionContext, tabId)).toBe('!');
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('原文已更新')).toBeVisible();
});

// FR-CACHE-02, FR-CACHE-04, TR-14, TR-15, TR-26, TR-28, UI-08, UI-19;
// C-31, C-36: Refresh re-runs a stale stored translation with the current catalog and model,
// and replaces it.
test('TestRefreshRun_StaleStoredTranslation_Refreshed_Replaced', async ({ extensionContext }) => {
  const { page } = await runAndStore(extensionContext);
  await changeSource(page);
  await page.reload();
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:1': {
      version: 3,
      site: 'kakuyomu',
      workId: '1',
      name: '作品',
      style: '更新後的風格',
      terms: [['勇者', '勇士']],
      notes: null,
      updatedAtMs: 2,
    },
  });

  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('原文已更新')).toBeVisible();
  await popup.getByRole('button', { name: '重新翻譯' }).click();

  await expect(page.locator('.bunkodeck-translation')).toHaveCount(4);
  await expect
    .poll(async () => {
      const stored = await readStorage(extensionContext);
      const record = stored[translationKey] as { paragraphs?: unknown[] } | undefined;
      return record?.paragraphs?.length ?? 0;
    })
    .toBe(4);
  const calls = await translationCalls(extensionContext);
  expect(calls).toHaveLength(2);
  const refreshCall = calls[1];
  if (refreshCall?.body === null || refreshCall?.body === undefined) {
    throw new Error('missing refresh request body');
  }
  const request = JSON.parse(refreshCall.body) as {
    model: string;
    messages: Array<{ content: string }>;
  };
  expect(request.model).toBe('mock-model');
  expect(request.messages[0]?.content).toContain('更新後的風格');

  const stored = await readStorage(extensionContext);
  const record = stored[translationKey] as {
    site: string;
    workId: string;
    episodeId: string;
    translatedBy: { provider: string; model: string };
  };
  expect(record.site).toBe('kakuyomu');
  expect(record.workId).toBe('1');
  expect(record.episodeId).toBe('2');
  expect(record.translatedBy).toEqual({ provider: 'opencode-go', model: 'mock-model' });
});
