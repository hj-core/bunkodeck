import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  badgeText,
  installProviderMock,
  kakuyomuEpisodeHtml,
  openEpisode,
  openPopup,
  readStorage,
  releaseProviderGate,
  removeStorage,
  seedStorage,
  sendToTab,
  tabIdOf,
  waitForGateAcquired,
  waitForProviderCalls,
} from './harness';

const kakuyomuUrl = 'https://kakuyomu.jp/works/1/episodes/2';
/** 5 paragraphs of about 500 characters: 3 in the first batch, 2 in the second. */
const episodeHtml = kakuyomuEpisodeHtml(
  [0, 1, 2, 3, 4].map((index) => `段落${index}：${'あ'.repeat(495)}`),
);
const translationKey = 'translation:kakuyomu:1:2';
const checkpointKey = 'checkpoint:kakuyomu:1:2';
const apiKey = 'sk-test-0123456789';

/** The settings the tab starts from. */
const settings = {
  version: 2,
  view: 'bilingual',
  activeModel: { provider: 'opencode-go', model: 'mock-model' },
  defaultStyle: null,
};

/** The part of a session-state reply this spec reads. */
interface SessionStateReply {
  type: string;
  state: { phase: string; done: number; total: number };
}

/** Seeds a key and a model, then opens the episode. */
async function openEpisodeWithKey(context: BrowserContext): Promise<Page> {
  await seedStorage(context, {
    settings,
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  return openEpisode(context, { url: kakuyomuUrl, html: episodeHtml });
}

/** Reads the session state of the episode tab. */
async function sessionState(context: BrowserContext, tabId: number): Promise<SessionStateReply> {
  return (await sendToTab(context, tabId, { type: 'readSessionState' })) as SessionStateReply;
}

/** The progress a session state carries, as one comparable value. */
async function progress(context: BrowserContext, tabId: number): Promise<string> {
  const { state } = await sessionState(context, tabId);
  return `${state.done}/${state.total}/${state.phase}`;
}

// FR-TRANS-01, FR-TRANS-04, FR-TRANS-07, FR-CACHE-01, TR-07, TR-26, TR-43, TR-45, TR-48,
// TR-73, UI-08, UI-10, UI-35; C-17: a Kakuyomu episode translates through the provider with two
// batches in flight, rises to 5 of 5, keeps the in-flight badge, then stores the record.
test('TestRunEpisode_KakuyomuEpisode_Started_TwoBatchesInjectedAndStored', async ({
  extensionContext,
}) => {
  const page = await openEpisodeWithKey(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }], gate: true });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);

  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect.poll(() => badgeText(extensionContext, tabId)).toBe('...');
  await waitForProviderCalls(extensionContext, 2);

  // The first batch of 3 paragraphs arrives while the second of 2 is held.
  await releaseProviderGate(extensionContext);
  await waitForGateAcquired(extensionContext, 1);
  await expect.poll(() => progress(extensionContext, tabId)).toBe('3/5/running');
  await releaseProviderGate(extensionContext);
  await expect.poll(() => progress(extensionContext, tabId)).toBe('5/5/idle');

  const blocks = page.locator('.bunkodeck-translation');
  const sources = page.locator('.widget-episodeBody p:not(.bunkodeck-translation)');
  await expect(blocks).toHaveCount(5);
  await expect(sources).toHaveCount(5);
  for (let index = 0; index < 5; index += 1) {
    const block = blocks.nth(index);
    const source = sources.nth(index);
    await expect(block).toHaveAttribute('lang', 'zh-Hant');
    await expect(block).toHaveText(`譯文：2:${index}`);
    // The Japanese paragraph stays in the page, and the block follows it.
    await expect(source).toContainText(`段落${index}：`);
    expect(
      await source.evaluate((element) =>
        element.nextElementSibling?.classList.contains('bunkodeck-translation'),
      ),
    ).toBe(true);
  }
  await expect.poll(() => badgeText(extensionContext, tabId)).toBe('');

  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('翻譯進度 5/5')).toBeVisible();

  const stored = await readStorage(extensionContext);
  const record = stored[translationKey] as {
    paragraphs: Array<{ id: string }>;
    translatedBy: { provider: string; model: string };
  };
  expect(record.paragraphs).toHaveLength(5);
  expect(record.translatedBy).toEqual({ provider: 'opencode-go', model: 'mock-model' });
  expect(stored[checkpointKey]).toBeUndefined();
});

// FR-STOR-01, FR-CACHE-01, TR-44, TR-84; C-43: a corrupt stored translation is treated as absent, replaced on completion, and reported once.
test('TestRunEpisode_CorruptTranslation_Started_Replaced', async ({ extensionContext }) => {
  await seedStorage(extensionContext, { [translationKey]: { version: 2 } });
  const page = await openEpisodeWithKey(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);

  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect.poll(() => progress(extensionContext, tabId)).toBe('5/5/idle');
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(5);
  const stored = await readStorage(extensionContext);
  const record = stored[translationKey] as { version: number; paragraphs: unknown[] };
  expect(record.version).toBe(3);
  expect(record.paragraphs).toHaveLength(5);

  const popup = await openPopup(extensionContext, { target: page });
  const translationSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '翻譯' }) });
  await expect(translationSection.getByRole('alert')).toHaveCount(1);
  await expect(translationSection.getByRole('alert')).toContainText(translationKey);
});

// FR-STOR-01, FR-CACHE-01, TR-44, TR-73, TR-84; C-43: a corrupt checkpoint is treated as absent, removed on completion, and reported once.
test('TestRunEpisode_CorruptCheckpoint_Started_Replaced', async ({ extensionContext }) => {
  await seedStorage(extensionContext, { [checkpointKey]: { version: 2 } });
  const page = await openEpisodeWithKey(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);

  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect.poll(() => progress(extensionContext, tabId)).toBe('5/5/idle');
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(5);
  const stored = await readStorage(extensionContext);
  expect(stored[translationKey]).toBeDefined();
  expect(stored[checkpointKey]).toBeUndefined();

  const popup = await openPopup(extensionContext, { target: page });
  const translationSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '翻譯' }) });
  await expect(translationSection.getByRole('alert')).toHaveCount(1);
  await expect(translationSection.getByRole('alert')).toContainText(checkpointKey);
});

// FR-STOR-01, FR-CAT-01, TR-44, TR-54, TR-88; C-43: a corrupt catalog during a run reports one catalog alert.
test('TestRunEpisode_CorruptCatalog_Started_ReportedCatalogOnce', async ({ extensionContext }) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:1': { version: 2 } });
  const page = await openEpisodeWithKey(extensionContext);
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);

  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect.poll(() => progress(extensionContext, tabId)).toBe('0/5/idle');
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(0);

  const reply = (await sendToTab(extensionContext, tabId, { type: 'readSessionState' })) as {
    state: { runFailure: unknown };
  };
  expect(reply.state.runFailure).toMatchObject({
    concept: 'catalog',
    subject: { site: 'kakuyomu', workId: '1' },
    cause: { source: 'storage', code: 'corrupt', recordKey: 'catalog:kakuyomu:1' },
  });

  const popup = await openPopup(extensionContext, { target: page });
  const translationSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '翻譯' }) });
  await expect(translationSection.getByRole('alert')).toHaveCount(1);
  await expect(translationSection.getByRole('alert')).toContainText('catalog:kakuyomu:1');
});

// FR-TRANS-01, FR-SITE-01, TR-10: a Narou short story (a work page with a body) translates.
test('TestRunEpisode_NarouShortStory_Started_Injected', async ({ extensionContext }) => {
  const shortUrl = 'https://ncode.syosetu.com/n1234ab/';
  await seedStorage(extensionContext, {
    settings,
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  const page = await openEpisode(extensionContext, {
    url: shortUrl,
    fixture: fileURLToPath(new URL('./fixtures/narou-episode.html', import.meta.url)),
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const tabId = await tabIdOf(extensionContext, shortUrl);

  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(3);
});

// FR-TRANS-01, FR-CACHE-01, FR-SITE-01, TR-10, TR-22, TR-26: a serialized Narou episode
// translates and stores its record under the work and episode IDs.
test('TestRunEpisode_NarouSerialEpisode_Started_InjectedAndStored', async ({
  extensionContext,
}) => {
  const episodeUrl = 'https://ncode.syosetu.com/n1234ab/1/';
  await seedStorage(extensionContext, {
    settings,
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  const page = await openEpisode(extensionContext, {
    url: episodeUrl,
    fixture: fileURLToPath(new URL('./fixtures/narou-episode.html', import.meta.url)),
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const tabId = await tabIdOf(extensionContext, episodeUrl);

  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(3);
  await expect
    .poll(async () => (await sessionState(extensionContext, tabId)).state.phase)
    .toBe('idle');
  const stored = await readStorage(extensionContext);
  expect(stored['translation:narou:n1234ab:1']).toBeDefined();
});

// FR-TRANS-04, FR-TRANS-08, TR-07, TR-08, TR-26, TR-43, TR-45, TR-83, UI-35:
// Stop cancels the sibling batch and keeps the shown paragraphs.
test('TestStopRun_FirstBatchShown_Stopped_KeepsParagraphs', async ({ extensionContext }) => {
  const page = await openEpisodeWithKey(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }], gate: true });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  const blocks = page.locator('.bunkodeck-translation');

  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await waitForProviderCalls(extensionContext, 2);
  await releaseProviderGate(extensionContext);
  await expect(blocks).toHaveCount(3);
  await sendToTab(extensionContext, tabId, { type: 'stopRun' });

  await expect.poll(() => badgeText(extensionContext, tabId)).toBe('');
  await expect(blocks).toHaveCount(3);
  await expect
    .poll(async () => (await sessionState(extensionContext, tabId)).state.phase)
    .toBe('idle');

  const stored = await readStorage(extensionContext);
  expect(stored[translationKey]).toBeUndefined();
  const checkpoint = stored[checkpointKey] as { paragraphs: unknown[] };
  expect(checkpoint.paragraphs).toHaveLength(3);
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('翻譯進度 3/5')).toBeVisible();
});

// FR-CACHE-06, TR-47, TR-71, TR-83: removing the checkpoint of a stopped run clears its shown state.
test('TestClearStored_AfterStoppedRun_CheckpointRemoved_ClearsBlocksAndProgress', async ({
  extensionContext,
}) => {
  const page = await openEpisodeWithKey(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }], gate: true });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  const blocks = page.locator('.bunkodeck-translation');

  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await waitForProviderCalls(extensionContext, 2);
  await releaseProviderGate(extensionContext);
  await expect(blocks).toHaveCount(3);
  await sendToTab(extensionContext, tabId, { type: 'stopRun' });
  await expect
    .poll(async () => (await sessionState(extensionContext, tabId)).state.phase)
    .toBe('idle');
  await expect(blocks).toHaveCount(3);
  await removeStorage(extensionContext, [checkpointKey]);
  await expect(blocks).toHaveCount(0);
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('翻譯進度 0/5')).toBeVisible();
});

// FR-CACHE-06, TR-47, TR-83: a clear during a run does not cancel it and its result is stored.
test('TestClearStored_DuringRun_Cleared_RunContinuesAndStores', async ({ extensionContext }) => {
  const page = await openEpisodeWithKey(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }], gate: true });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  const blocks = page.locator('.bunkodeck-translation');

  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await waitForProviderCalls(extensionContext, 2);
  await releaseProviderGate(extensionContext);
  await expect(blocks).toHaveCount(3);
  await removeStorage(extensionContext, [translationKey, checkpointKey]);
  await releaseProviderGate(extensionContext);
  await expect(blocks).toHaveCount(5);
  await expect
    .poll(async () => (await sessionState(extensionContext, tabId)).state.phase)
    .toBe('idle');
  const stored = await readStorage(extensionContext);
  const record = stored[translationKey] as { paragraphs: unknown[] };
  expect(record.paragraphs).toHaveLength(5);
  expect(stored[checkpointKey]).toBeUndefined();
});
