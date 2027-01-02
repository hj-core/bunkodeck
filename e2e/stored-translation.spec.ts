import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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
  removeStorage,
  seedStorage,
  sendToTab,
  tabIdOf,
} from './harness';

const kakuyomuUrl = 'https://kakuyomu.jp/works/1/episodes/2';
const translationKey = 'translation:kakuyomu:1:2';
const narouUrl = 'https://ncode.syosetu.com/n1234ab/1/';
const narouTranslationKey = 'translation:narou:n1234ab:1';
const narouFixture = readFileSync(
  fileURLToPath(new URL('./fixtures/narou-episode.html', import.meta.url)),
  'utf8',
);
const apiKey = 'sk-test-0123456789';
const episodeHtml = kakuyomuEpisodeHtml(['一番目', '二番目', '三番目']);
const changedHtml = kakuyomuEpisodeHtml(['一番目', '二番目', '三番目', '四番目']);

/** One stored translation record of the episode with the given paragraph IDs. */
function storedRecord(ids: string[], textPrefix = '譯文：', episodeTitle = '譯題') {
  return {
    version: 5,
    site: 'kakuyomu',
    workId: '1',
    episodeId: '2',
    translatedBy: { provider: 'opencode-go', model: 'mock-model' },
    episodeTitle,
    paragraphs: ids.map((id) => ({ id, text: `${textPrefix}${id}` })),
    sourceFingerprint: null,
    updatedAtMs: 1,
  };
}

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
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(4);
  await settled(context, tabId);
  return { page, tabId };
}

/** Serves another episode body on the same URL. */
async function changeSource(page: Page): Promise<void> {
  await serveSource(page, changedHtml);
}

/** Serves one episode HTML on the episode URL. */
async function serveSource(page: Page, html: string): Promise<void> {
  await page.unroute(kakuyomuUrl);
  await page.route(kakuyomuUrl, (route) => route.fulfill({ body: html, contentType: 'text/html' }));
}

// FR-CACHE-07, TR-28, UI-08; C-17: reopening an episode injects its stored translation with no request.
test('TestInjectStored_StoredTranslation_Reopened_InjectedWithoutRequest', async ({
  extensionContext,
}) => {
  const { page } = await runAndStore(extensionContext);
  const calls = (await translationCalls(extensionContext)).length;

  await page.reload();
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(4);
  await expect(page.locator('.widget-episodeHeader .bunkodeck-translation')).toHaveText(
    '譯文：2:title',
  );
  await expect(page.locator('.widget-episodeBody .bunkodeck-translation').first()).toHaveText(
    '譯文：2:body:0',
  );
  expect((await translationCalls(extensionContext)).length).toBe(calls);

  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('翻譯進度 4/4')).toBeVisible();
});

// TR-96: an old stored translation without indentation is shown and kept as stored.
test('TestInjectStored_OldStoredWithoutIndentation_Opened_KeptAsStored', async ({
  extensionContext,
}) => {
  await seedKeyAndModel(extensionContext);
  const record = storedRecord(['2:body:0', '2:body:1']);
  await seedStorage(extensionContext, { [translationKey]: record });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const indentedHtml = kakuyomuEpisodeHtml(['　一番目', ' 二番目']);
  const page = await openEpisode(extensionContext, { url: kakuyomuUrl, html: indentedHtml });
  await expect(page.locator('.widget-episodeBody .bunkodeck-translation')).toHaveCount(2);
  const block = page.locator('.widget-episodeBody .bunkodeck-translation').first();
  expect(await block.textContent()).toBe('譯文：2:body:0');
  const stored = await readStorage(extensionContext);
  expect(stored[translationKey]).toEqual(record);
  expect((await translationCalls(extensionContext)).length).toBe(0);
});

// FR-CACHE-02, FR-CACHE-08, TR-28, TR-45, TR-74, UI-08, UI-10, UI-35, UI-39; C-36: a changed source keeps the stored translation and marks it stale.
test('TestInjectStored_ChangedSource_Reopened_StaleHintAndBadge', async ({ extensionContext }) => {
  const { page, tabId } = await runAndStore(extensionContext);
  await changeSource(page);

  await page.reload();
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(4);
  await expect.poll(() => badgeText(extensionContext, tabId)).toBe('!');
  const popup = await openPopup(extensionContext, { target: page });
  const staleHint = popup.getByText('原文已更新');
  await expect(staleHint).toBeVisible();
  await expect(staleHint).toHaveClass('warning');
  await expect(staleHint).toHaveAttribute('role', 'status');
});

// FR-TRANS-04, TR-28, TR-139, UI-08; C-17: stored progress counts only IDs present in the current episode.
test('TestInjectStored_ShrunkStored_Opened_ProgressWithinTotal', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await seedStorage(extensionContext, {
    [translationKey]: storedRecord(['2:body:0', '2:body:1', '2:body:2', '2:body:9']),
  });
  const page = await openEpisode(extensionContext, { url: kakuyomuUrl, html: episodeHtml });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(4);
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('翻譯進度 4/4')).toBeVisible();
});

// FR-TRANS-04, TR-28, TR-139, UI-08; C-17: a grown episode counts only the stored IDs it has.
test('TestInjectStored_GrownStored_Opened_ProgressWithinTotal', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await seedStorage(extensionContext, { [translationKey]: storedRecord(['2:body:0']) });
  const page = await openEpisode(extensionContext, { url: kakuyomuUrl, html: episodeHtml });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(2);
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('翻譯進度 2/4')).toBeVisible();
});

// FR-TRANS-04, TR-28, TR-139, UI-08; C-17: a missing stored ID is not counted or injected.
test('TestInjectStored_MissingStoredID_Opened_ProgressWithinTotal', async ({
  extensionContext,
}) => {
  await seedKeyAndModel(extensionContext);
  await seedStorage(extensionContext, {
    [translationKey]: storedRecord(['2:body:0', '2:body:9']),
  });
  const page = await openEpisode(extensionContext, { url: kakuyomuUrl, html: episodeHtml });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(2);
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('翻譯進度 2/4')).toBeVisible();
});

// FR-CACHE-06, TR-47, TR-123, TR-127, UI-08; C-11, C-17: clearing stored translations while idle clears the page and resets progress.
test('TestClearStored_Idle_Cleared_ClearsBlocksAndResetsProgress', async ({ extensionContext }) => {
  const { page } = await runAndStore(extensionContext);
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('翻譯進度 4/4')).toBeVisible();
  const storage = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '儲存空間' }) });
  await storage.getByRole('button', { name: '清除翻譯' }).click();
  await popup.getByRole('dialog').getByRole('button', { name: '清除翻譯' }).click();
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(0);
  await expect(popup.getByText('翻譯進度 0/4')).toBeVisible();
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toBeVisible();
});

// FR-CACHE-09, TR-123, UI-08; C-17: a clear during finishing clears the page and progress after finishing.
test('TestClearStored_DuringFinishing_Finished_ClearsBlocksAndProgress', async ({
  extensionContext,
}) => {
  await seedKeyAndModel(extensionContext);
  const huge = '長'.repeat(1_000_000);
  await seedStorage(extensionContext, {
    [translationKey]: {
      ...storedRecord(['2:body:0', '2:body:1', '2:body:2']),
      paragraphs: ['2:body:0', '2:body:1', '2:body:2'].map((id) => ({
        id,
        text: `${huge}${id}`,
      })),
    },
  });
  const page = await openEpisode(extensionContext, { url: kakuyomuUrl, html: episodeHtml });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(4);
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect
    .poll(
      async () => {
        const reply = (await sendToTab(extensionContext, tabId, {
          type: 'readSessionState',
        })) as { state: { phase: string } };
        return reply.state.phase;
      },
      { timeout: 5000, intervals: [1] },
    )
    .toBe('finishing');
  await removeStorage(extensionContext, [translationKey]);
  await expect
    .poll(async () => {
      const reply = (await sendToTab(extensionContext, tabId, {
        type: 'readSessionState',
      })) as { state: { phase: string } };
      return reply.state.phase;
    })
    .toBe('idle');
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(0);
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('翻譯進度 0/4')).toBeVisible();
});

// FR-CACHE-08, FR-CACHE-04, TR-14, TR-15, TR-26, TR-28, UI-08, UI-19;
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

  await expect(page.locator('.bunkodeck-translation')).toHaveCount(5);
  await expect
    .poll(async () => {
      const stored = await readStorage(extensionContext);
      const record = stored[translationKey] as
        | {
            episodeTitle?: string;
            paragraphs?: unknown[];
          }
        | undefined;
      return `${record?.episodeTitle ?? ''}/${record?.paragraphs?.length ?? 0}`;
    })
    .toBe('譯文：2:title/4');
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

/** A legacy version 3 stored translation record with the given body paragraphs. */
function legacyRecord(ids: string[]) {
  return {
    version: 3,
    site: 'kakuyomu',
    workId: '1',
    episodeId: '2',
    translatedBy: { provider: 'opencode-go', model: 'mock-model' },
    paragraphs: ids.map((id) => ({ id, text: `旧訳：${id}` })),
    sourceFingerprint: '5b11f61b9f64ff1c',
    updatedAtMs: 1,
  };
}

// FR-CACHE-08, TR-122, TR-28, TR-74, TR-75, TR-139, UI-08, UI-10, UI-35, UI-39; C-17, C-36:
// a migrated version 3 record opens with its body only, shows no title block, is stale,
// counts (N-1)/N, leaves the original title visible in translation-only, and is not rewritten.
test('TestInjectStored_MigratedV3Translation_Opened_BodyOnlyStaleAndProgress', async ({
  extensionContext,
}) => {
  await seedKeyAndModel(extensionContext);
  await seedStorage(extensionContext, {
    [translationKey]: legacyRecord(['2:0', '2:1', '2:2']),
  });
  const page = await openEpisode(extensionContext, { url: kakuyomuUrl, html: episodeHtml });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(3);
  await expect(page.locator('.widget-episodeHeader .bunkodeck-translation')).toHaveCount(0);
  await expect.poll(() => badgeText(extensionContext, tabId)).toBe('!');

  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('翻譯進度 3/4')).toBeVisible();
  await expect(popup.getByText('原文已更新')).toBeVisible();
  await popup.getByRole('button', { name: '僅譯文' }).click();
  await expect(page.locator('.widget-episodeHeader h1')).toBeVisible();
  await expect(
    page.locator('.widget-episodeBody p:not(.bunkodeck-translation)').first(),
  ).toBeHidden();

  const stored = await readStorage(extensionContext);
  expect(stored[translationKey]).toMatchObject({
    version: 3,
    sourceFingerprint: '5b11f61b9f64ff1c',
  });
});

// FR-CACHE-08, TR-122, TR-28, TR-74, TR-139, UI-08, UI-10, UI-35, UI-39; C-17, C-36:
// a migrated version 3 record under a blank current title counts the title unit done,
// shows no title block and is still stale.
test('TestInjectStored_MigratedV3BlankTitle_Opened_TitleDoneStale', async ({
  extensionContext,
}) => {
  await seedKeyAndModel(extensionContext);
  const blankTitleHtml = kakuyomuEpisodeHtml(['一番目', '二番目', '三番目']).replace(
    '<h1>第一話</h1>',
    '<h1>   </h1>',
  );
  await seedStorage(extensionContext, {
    [translationKey]: legacyRecord(['2:0', '2:1', '2:2']),
  });
  const page = await openEpisode(extensionContext, { url: kakuyomuUrl, html: blankTitleHtml });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(3);
  await expect.poll(() => badgeText(extensionContext, tabId)).toBe('!');
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('翻譯進度 4/4')).toBeVisible();
  await expect(popup.getByText('原文已更新')).toBeVisible();
});

const staleTitleCases: Array<[string, string]> = [
  [
    'Blank',
    kakuyomuEpisodeHtml(['一番目', '二番目', '三番目']).replace('<h1>第一話</h1>', '<h1>   </h1>'),
  ],
  ['Absent', kakuyomuEpisodeHtml(['一番目', '二番目', '三番目']).replace('<h1>第一話</h1>', '')],
];

// FR-CACHE-07, FR-CACHE-04, TR-103, TR-122, TR-28: Narou preface and afterword sections reopen from storage and refresh.
test('TestInjectStored_NarouSections_Reopened_InjectedAndRefreshed', async ({
  extensionContext,
}) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, { url: narouUrl, html: narouFixture });
  const tabId = await tabIdOf(extensionContext, narouUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(6);
  await settled(extensionContext, tabId);
  const calls = (await translationCalls(extensionContext)).length;

  await page.reload();
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(6);
  await expect(page.locator('.p-novel__text--preface p + .bunkodeck-translation')).toHaveText(
    '譯文：1:preface:0',
  );
  await expect(page.locator('.p-novel__text--afterword p + .bunkodeck-translation')).toHaveText(
    '譯文：1:afterword:0',
  );
  expect((await translationCalls(extensionContext)).length).toBe(calls);

  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('翻譯進度 6/6')).toBeVisible();
  await popup.getByRole('button', { name: '重新翻譯' }).click();
  await expect.poll(async () => (await translationCalls(extensionContext)).length).toBe(calls + 1);
  await settled(extensionContext, tabId);
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(6);
  const stored = await readStorage(extensionContext);
  const record = stored[narouTranslationKey] as {
    version: number;
    paragraphs: Array<{ id: string }>;
  };
  expect(record.version).toBe(5);
  expect(record.paragraphs.map((paragraph) => paragraph.id)).toEqual([
    '1:preface:0',
    '1:body:0',
    '1:body:1',
    '1:body:2',
    '1:afterword:0',
  ]);
});

// FR-CACHE-08, FR-CACHE-04, TR-122, TR-28, TR-74, TR-75, TR-139: a migrated version 4 record shows body only and stale, then refreshes all sections.
test('TestInjectStored_MigratedV4Sections_Opened_BodyOnlyStaleThenRefreshed', async ({
  extensionContext,
}) => {
  await seedKeyAndModel(extensionContext);
  await seedStorage(extensionContext, {
    [narouTranslationKey]: {
      version: 4,
      site: 'narou',
      workId: 'n1234ab',
      episodeId: '1',
      translatedBy: { provider: 'opencode-go', model: 'mock-model' },
      episodeTitle: '旧題',
      paragraphs: [
        { id: '1:0', text: '旧訳：1:0' },
        { id: '1:1', text: '旧訳：1:1' },
        { id: '1:2', text: '旧訳：1:2' },
      ],
      sourceFingerprint: '5b11f61b9f64ff1c',
      updatedAtMs: 1,
    },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, { url: narouUrl, html: narouFixture });
  const tabId = await tabIdOf(extensionContext, narouUrl);

  await expect(page.locator('.bunkodeck-translation')).toHaveCount(4);
  await expect(page.locator('.p-novel__text--preface p + .bunkodeck-translation')).toHaveCount(0);
  await expect(page.locator('.p-novel__text--afterword p + .bunkodeck-translation')).toHaveCount(0);
  await expect.poll(() => badgeText(extensionContext, tabId)).toBe('!');
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('翻譯進度 4/6')).toBeVisible();
  await expect(popup.getByText('原文已更新')).toBeVisible();

  await popup.getByRole('button', { name: '重新翻譯' }).click();
  await expect
    .poll(async () => (await translationCalls(extensionContext)).length)
    .toBeGreaterThan(0);
  await settled(extensionContext, tabId);
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(6);
  const stored = await readStorage(extensionContext);
  const record = stored[narouTranslationKey] as {
    version: number;
    paragraphs: Array<{ id: string }>;
  };
  expect(record.version).toBe(5);
  expect(record.paragraphs.map((paragraph) => paragraph.id)).toEqual([
    '1:preface:0',
    '1:body:0',
    '1:body:1',
    '1:body:2',
    '1:afterword:0',
  ]);
});

for (const [caseName, html] of staleTitleCases) {
  // FR-CACHE-08, TR-28, TR-48, TR-139, UI-08, UI-10, UI-35, UI-37, UI-39; C-17, C-36:
  // a stale non-empty stored title on a blank or absent source title shows no title
  // block, keeps the stale state and counts the title unit done.
  test(`TestInjectStored_StaleTitle${caseName}Source_Opened_NoTitleBlockStale`, async ({
    extensionContext,
  }) => {
    const { page, tabId } = await runAndStore(extensionContext);
    await serveSource(page, html);
    await page.reload();
    await expect(page.locator('.widget-episodeHeader .bunkodeck-translation')).toHaveCount(0);
    await expect(page.locator('.widget-episodeBody .bunkodeck-translation')).toHaveCount(3);
    await expect(page.locator('.bunkodeck-translation')).toHaveCount(3);
    await expect.poll(() => badgeText(extensionContext, tabId)).toBe('!');
    const popup = await openPopup(extensionContext, { target: page });
    await expect(popup.getByText('翻譯進度 4/4')).toBeVisible();
    await expect(popup.getByText('原文已更新')).toBeVisible();
  });
}
