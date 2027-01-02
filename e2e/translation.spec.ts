import { fileURLToPath } from 'node:url';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  badgeText,
  installProviderMock,
  kakuyomuEpisodeHtml,
  openEpisode,
  openPopup,
  providerCalls,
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

/** Asserts that the source title's margin is reduced to a non-empty gap distinct from the saved value. */
async function expectReducedTitleGap(source: Locator, originalMargin: string): Promise<void> {
  const gap = await source.evaluate((element) => (element as HTMLElement).style.marginBlockEnd);
  expect(gap.trim()).not.toBe('');
  expect(gap).not.toBe(originalMargin);
  expect(Number.parseFloat(gap)).toBeGreaterThan(0);
}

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
// batches in flight, rises to 6 of 6, keeps the in-flight badge, then stores the record.
test('TestRunEpisode_KakuyomuEpisode_Started_TwoBatchesInjectedAndStored', async ({
  extensionContext,
}) => {
  const page = await openEpisodeWithKey(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }], gate: true });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);

  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect.poll(() => badgeText(extensionContext, tabId)).toBe('...');
  await waitForProviderCalls(extensionContext, 2);

  // The first batch of 3 body paragraphs and the title arrives while the second of 2 is held.
  await releaseProviderGate(extensionContext);
  await waitForGateAcquired(extensionContext, 1);
  await expect.poll(() => progress(extensionContext, tabId)).toBe('4/6/running');
  await releaseProviderGate(extensionContext);
  await expect.poll(() => progress(extensionContext, tabId)).toBe('6/6/idle');

  const titleSource = page.locator('.widget-episodeHeader h1');
  const titleBlock = page.locator('.widget-episodeHeader .bunkodeck-translation');
  await expect(titleSource).toContainText('第一話');
  await expect(titleBlock).toHaveCount(1);
  await expect(titleBlock).toHaveAttribute('lang', 'zh-Hant');
  await expect(titleBlock).toHaveText('譯文：2:title');
  expect(
    await titleSource.evaluate((element) =>
      element.nextElementSibling?.classList.contains('bunkodeck-translation'),
    ),
  ).toBe(true);
  const blocks = page.locator('.widget-episodeBody .bunkodeck-translation');
  const sources = page.locator('.widget-episodeBody p:not(.bunkodeck-translation)');
  await expect(blocks).toHaveCount(5);
  await expect(sources).toHaveCount(5);
  for (let index = 0; index < 5; index += 1) {
    const block = blocks.nth(index);
    const source = sources.nth(index);
    await expect(block).toHaveAttribute('lang', 'zh-Hant');
    await expect(block).toHaveText(`譯文：2:body:${index}`);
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
  await expect(popup.getByText('翻譯進度 6/6')).toBeVisible();

  const stored = await readStorage(extensionContext);
  const record = stored[translationKey] as {
    version: number;
    episodeTitle: string;
    paragraphs: Array<{ id: string }>;
    translatedBy: { provider: string; model: string };
  };
  expect(record.version).toBe(5);
  expect(record.episodeTitle).toBe('譯文：2:title');
  expect(record.paragraphs).toHaveLength(5);
  expect(record.translatedBy).toEqual({ provider: 'opencode-go', model: 'mock-model' });
  expect(stored[checkpointKey]).toBeUndefined();

  // The title is requested only in the first batch, not in the later batch prompt.
  const calls = (await providerCalls(extensionContext)).filter((call) =>
    call.url.endsWith('/chat/completions'),
  );
  expect(calls).toHaveLength(2);
  expect(calls[0]?.body).toContain('[2:title]');
  expect(calls[1]?.body).not.toContain('[2:title]');
});

// FR-TRANS-11, TR-95, TR-96, UI-16: leading indentation is restored in the stored translation
// and displayed with whitespace-preserving rendering in the page.
test('TestRunEpisode_IndentedParagraphs_Started_IndentRestoredInPageAndStored', async ({
  extensionContext,
}) => {
  const indentedHtml = kakuyomuEpisodeHtml(['　一番目', ' 二番目', '三番目']);
  await seedStorage(extensionContext, {
    settings,
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, { url: kakuyomuUrl, html: indentedHtml });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(4);
  await expect.poll(() => progress(extensionContext, tabId)).toBe('4/4/idle');

  const blocks = page.locator('.widget-episodeBody .bunkodeck-translation');
  await expect(blocks).toHaveCount(3);
  expect(await blocks.nth(0).textContent()).toBe('　譯文：2:body:0');
  expect(await blocks.nth(1).textContent()).toBe(' 譯文：2:body:1');
  expect(await blocks.nth(2).textContent()).toBe('譯文：2:body:2');
  const paragraphWhiteSpace = await blocks
    .nth(0)
    .evaluate((element) => getComputedStyle(element).whiteSpace);
  expect(paragraphWhiteSpace).not.toBe('normal');
  const titleBlock = page.locator('.widget-episodeHeader .bunkodeck-translation');
  expect(await titleBlock.evaluate((element) => getComputedStyle(element).whiteSpace)).not.toBe(
    paragraphWhiteSpace,
  );

  const stored = await readStorage(extensionContext);
  const record = stored[translationKey] as {
    episodeTitle: string;
    paragraphs: Array<{ id: string; text: string }>;
  };
  expect(record.episodeTitle).toBe('譯文：2:title');
  expect(record.paragraphs).toEqual([
    { id: '2:body:0', text: '　譯文：2:body:0' },
    { id: '2:body:1', text: ' 譯文：2:body:1' },
    { id: '2:body:2', text: '譯文：2:body:2' },
  ]);
});

// FR-STOR-01, FR-CACHE-01, TR-44, TR-136; C-43: a corrupt stored translation is treated as absent, replaced on completion, and reported once.
test('TestRunEpisode_CorruptTranslation_Started_Replaced', async ({ extensionContext }) => {
  await seedStorage(extensionContext, { [translationKey]: { version: 2 } });
  const page = await openEpisodeWithKey(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);

  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect.poll(() => progress(extensionContext, tabId)).toBe('6/6/idle');
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(6);
  const stored = await readStorage(extensionContext);
  const record = stored[translationKey] as { version: number; paragraphs: unknown[] };
  expect(record.version).toBe(5);
  expect(record.paragraphs).toHaveLength(5);

  const popup = await openPopup(extensionContext, { target: page });
  const translationSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '翻譯' }) });
  await expect(translationSection.getByRole('alert')).toHaveCount(1);
  await expect(translationSection.getByRole('alert')).toContainText(translationKey);
});

// FR-STOR-01, FR-CACHE-01, TR-44, TR-73, TR-136; C-43: a corrupt checkpoint is treated as absent, removed on completion, and reported once.
test('TestRunEpisode_CorruptCheckpoint_Started_Replaced', async ({ extensionContext }) => {
  await seedStorage(extensionContext, { [checkpointKey]: { version: 2 } });
  const page = await openEpisodeWithKey(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);

  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect.poll(() => progress(extensionContext, tabId)).toBe('6/6/idle');
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(6);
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
  await expect.poll(() => progress(extensionContext, tabId)).toBe('0/6/idle');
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

// FR-TRANS-01, FR-SITE-01, TR-103: a Narou short story (a work page with a body) translates.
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
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(6);
  const titleBlock = page.locator('h1.p-novel__title + .bunkodeck-translation');
  await expect(titleBlock).toHaveCount(1);
  await expect(titleBlock).toHaveText('譯文：n1234ab:title');
  await expect(page.locator('.p-novel__text--preface p + .bunkodeck-translation')).toHaveText(
    '譯文：n1234ab:preface:0',
  );
  await expect(page.locator('.p-novel__text--afterword p + .bunkodeck-translation')).toHaveText(
    '譯文：n1234ab:afterword:0',
  );
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('翻譯進度 6/6')).toBeVisible();
});

// FR-TRANS-01, FR-CACHE-01, FR-SITE-01, TR-103, TR-22, TR-26: a serialized Narou episode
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
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(6);
  await expect
    .poll(async () => (await sessionState(extensionContext, tabId)).state.phase)
    .toBe('idle');
  const stored = await readStorage(extensionContext);
  const record = stored['translation:narou:n1234ab:1'] as {
    version: number;
    episodeTitle: string;
    paragraphs: Array<{ id: string }>;
  };
  expect(record.version).toBe(5);
  expect(record.episodeTitle).toBe('譯文：1:title');
  expect(record.paragraphs.map((paragraph) => paragraph.id)).toEqual([
    '1:preface:0',
    '1:body:0',
    '1:body:1',
    '1:body:2',
    '1:afterword:0',
  ]);
});

// FR-TRANS-02, TR-09, TR-103, TR-104: a Narou episode without preface or afterword containers translates only title and body.
test('TestRunEpisode_NarouWithoutSections_Started_TranslatesBodyOnly', async ({
  extensionContext,
}) => {
  const episodeUrl = 'https://ncode.syosetu.com/n1234ab/1/';
  const html = `<!doctype html>
<html lang="ja">
  <head><meta charset="utf-8" /><title>テスト作品</title></head>
  <body>
    <main>
      <h1 class="p-novel__title">第一話</h1>
      <div class="p-novel__body">
        <div class="js-novel-text p-novel__text">
          <p>本文一。</p>
          <p>本文二。</p>
        </div>
      </div>
    </main>
  </body>
</html>`;
  await seedStorage(extensionContext, {
    settings,
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, { url: episodeUrl, html });
  const tabId = await tabIdOf(extensionContext, episodeUrl);

  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(3);
  await expect
    .poll(async () => (await sessionState(extensionContext, tabId)).state.phase)
    .toBe('idle');
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('翻譯進度 3/3')).toBeVisible();
  const stored = await readStorage(extensionContext);
  const record = stored['translation:narou:n1234ab:1'] as {
    paragraphs: Array<{ id: string }>;
  };
  expect(record.paragraphs.map((paragraph) => paragraph.id)).toEqual(['1:body:0', '1:body:1']);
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
  await expect(blocks).toHaveCount(4);
  await sendToTab(extensionContext, tabId, { type: 'stopRun' });

  await expect.poll(() => badgeText(extensionContext, tabId)).toBe('');
  await expect(blocks).toHaveCount(4);
  await expect
    .poll(async () => (await sessionState(extensionContext, tabId)).state.phase)
    .toBe('idle');

  const stored = await readStorage(extensionContext);
  expect(stored[translationKey]).toBeUndefined();
  const checkpoint = stored[checkpointKey] as { episodeTitle: string; paragraphs: unknown[] };
  expect(checkpoint.episodeTitle).toBe('譯文：2:title');
  expect(checkpoint.paragraphs).toHaveLength(3);
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('翻譯進度 4/6')).toBeVisible();
});

// FR-CACHE-06, TR-47, TR-123, TR-127: removing the checkpoint of a stopped run clears its shown state.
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
  await expect(blocks).toHaveCount(4);
  await sendToTab(extensionContext, tabId, { type: 'stopRun' });
  await expect
    .poll(async () => (await sessionState(extensionContext, tabId)).state.phase)
    .toBe('idle');
  await expect(blocks).toHaveCount(4);
  await removeStorage(extensionContext, [checkpointKey]);
  await expect(blocks).toHaveCount(0);
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByText('翻譯進度 0/6')).toBeVisible();
});

// FR-CACHE-09, TR-47, TR-123: a clear during a run does not cancel it and its result is stored.
test('TestClearStored_DuringRun_Cleared_RunContinuesAndStores', async ({ extensionContext }) => {
  const page = await openEpisodeWithKey(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }], gate: true });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  const blocks = page.locator('.bunkodeck-translation');

  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await waitForProviderCalls(extensionContext, 2);
  await releaseProviderGate(extensionContext);
  await expect(blocks).toHaveCount(4);
  await removeStorage(extensionContext, [translationKey, checkpointKey]);
  await releaseProviderGate(extensionContext);
  await expect(blocks).toHaveCount(6);
  await expect
    .poll(async () => (await sessionState(extensionContext, tabId)).state.phase)
    .toBe('idle');
  const stored = await readStorage(extensionContext);
  const record = stored[translationKey] as { episodeTitle: string; paragraphs: unknown[] };
  expect(record.episodeTitle).toBe('譯文：2:title');
  expect(record.paragraphs).toHaveLength(5);
  expect(stored[checkpointKey]).toBeUndefined();
});

// FR-TRANS-10, TR-108, TR-138, UI-06, UI-37; C-17: an episode with no body paragraphs still translates its title in a title-only batch.
test('TestRunEpisode_TitleOnlyEpisode_Started_TitleTranslatedStored', async ({
  extensionContext,
}) => {
  const page = await openEpisodeWithKey(extensionContext);
  const titleOnlyHtml = kakuyomuEpisodeHtml([]).replace(
    '</head>',
    `<style>
      .widget-episodeHeader { margin: 0 auto; max-width: 400px; text-align: center; }
      .widget-episodeHeader h1 { display: inline-block; font-size: 28px; line-height: 36px; }
      .widget-episodeBody { margin: 0 auto; max-width: 400px; }
    </style></head>`,
  );
  await page.unroute(kakuyomuUrl);
  await page.route(kakuyomuUrl, (route) =>
    route.fulfill({ body: titleOnlyHtml, contentType: 'text/html' }),
  );
  await page.reload();
  await page.locator('.bunkodeck').waitFor({ state: 'attached' });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect.poll(() => progress(extensionContext, tabId)).toBe('1/1/idle');
  await expect(page.locator('.widget-episodeHeader .bunkodeck-translation')).toHaveCount(1);
  const titleBox = await page.locator('.widget-episodeHeader .bunkodeck-title').boundingBox();
  const bodyBox = await page.locator('.widget-episodeBody').evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.x, width: rect.width };
  });
  if (titleBox === null) {
    throw new Error('missing title box');
  }
  expect(Math.abs(titleBox.x - bodyBox.x)).toBeLessThan(1);
  expect(Math.abs(titleBox.width - bodyBox.width)).toBeLessThan(1);
  const calls = (await providerCalls(extensionContext)).filter((call) =>
    call.url.endsWith('/chat/completions'),
  );
  expect(calls).toHaveLength(1);
  expect(calls[0]?.body).toContain('[2:title]');
  const stored = await readStorage(extensionContext);
  expect(stored[translationKey]).toMatchObject({
    version: 5,
    episodeTitle: '譯文：2:title',
    paragraphs: [],
  });
});

// FR-TRANS-01, FR-TRANS-10, FR-VIEW-01, FR-VIEW-04, TR-48, TR-126, UI-37, UI-48, UI-71: the Kakuyomu title block follows
// the source title's typography and alignment, aligns with the body reading column, and moves
// the source title's bottom margin below the block, restoring it in original-only view.
test('TestRunEpisode_KakuyomuTitle_Started_PresentationAlignedAndMarginRelocated', async ({
  extensionContext,
}) => {
  const html = kakuyomuEpisodeHtml(['一番目。', '二番目。']).replace(
    '</head>',
    `<style>
      .widget-episodeHeader { text-align: center; }
      .widget-episodeHeader h1 {
        display: inline-block;
        font-family: Georgia, serif;
        font-size: 32px;
        font-weight: 700;
        line-height: 40px;
        margin-bottom: 60px;
      }
      .widget-episodeBody {
        margin: 0 auto;
        max-width: 400px;
        padding-left: 16px;
        border-left: 3px solid transparent;
      }
    </style></head>`,
  );
  await seedStorage(extensionContext, {
    settings,
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, { url: kakuyomuUrl, html });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect.poll(() => progress(extensionContext, tabId)).toBe('3/3/idle');

  const titleSource = page.locator('.widget-episodeHeader h1');
  const titleBlock = page.locator('.widget-episodeHeader .bunkodeck-title');
  await expect(titleBlock).toHaveClass(/bunkodeck-title/);
  const readType = (locator: typeof titleSource) =>
    locator.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
        lineHeight: style.lineHeight,
        textAlign: style.textAlign,
      };
    });
  expect(await readType(titleBlock)).toEqual(await readType(titleSource));
  await expectReducedTitleGap(titleSource, '60px');
  expect(
    await titleBlock.evaluate((element) =>
      (element as HTMLElement).style.getPropertyValue('--bd-title-margin-end'),
    ),
  ).toBe('60px');
  await expect
    .poll(() => titleBlock.evaluate((element) => getComputedStyle(element).marginBlockEnd))
    .toBe('60px');
  const titleBox = await titleBlock.boundingBox();
  const paragraphBox = await page
    .locator('.widget-episodeBody .bunkodeck-translation')
    .first()
    .boundingBox();
  if (titleBox === null || paragraphBox === null) {
    throw new Error('missing bounding box');
  }
  expect(Math.abs(titleBox.x - paragraphBox.x)).toBeLessThan(1);

  const popup = await openPopup(extensionContext, { target: page });
  await popup.getByRole('button', { name: '僅原文' }).click();
  await expect(titleBlock).toBeHidden();
  expect(await titleSource.evaluate((element) => getComputedStyle(element).marginBlockEnd)).toBe(
    '60px',
  );
  await popup.getByRole('button', { name: '雙語' }).click();
  await expect(titleBlock).toBeVisible();
  await expectReducedTitleGap(titleSource, '60px');
  await page.setViewportSize({ width: 700, height: 800 });
  await expect
    .poll(async () => {
      const resizedTitle = await titleBlock.boundingBox();
      const resizedParagraph = await page
        .locator('.widget-episodeBody .bunkodeck-translation')
        .first()
        .boundingBox();
      return resizedTitle === null || resizedParagraph === null
        ? Number.POSITIVE_INFINITY
        : Math.abs(resizedTitle.x - resizedParagraph.x);
    })
    .toBeLessThan(1);
});

// FR-TRANS-01, FR-TRANS-10, TR-48, TR-103, TR-126, UI-37, UI-48, UI-71: the Narou title block follows the Narou
// title typography and alignment, aligns with the inset text column, and relocates its margin.
test('TestRunEpisode_NarouTitle_Started_PresentationAlignedAndMarginRelocated', async ({
  extensionContext,
}) => {
  const narouUrl = 'https://ncode.syosetu.com/n1234ab/1/';
  const html = `<!doctype html>
<html lang="ja">
  <head><meta charset="utf-8" /><title>測試作品</title>
    <style>
      .p-novel { max-width: 800px; margin: 0 auto; }
      .p-novel__title {
        text-align: center;
        font-family: Georgia, serif;
        font-size: 27px;
        font-weight: 700;
        line-height: 36px;
        margin-bottom: 20px;
      }
      .p-novel__text { margin-left: 65px; margin-right: 65px; }
    </style>
  </head>
  <body>
    <main>
      <article class="p-novel">
        <div class="c-announce"><a href="/n1234ab">作品名</a></div>
        <h1 class="p-novel__title">第一話</h1>
        <div class="p-novel__body">
          <div class="js-novel-text p-novel__text"><p>一段落。</p></div>
        </div>
      </article>
    </main>
  </body>
</html>`;
  await seedStorage(extensionContext, {
    settings,
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, { url: narouUrl, html });
  const tabId = await tabIdOf(extensionContext, narouUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect.poll(() => progress(extensionContext, tabId)).toBe('2/2/idle');

  const titleSource = page.locator('h1.p-novel__title');
  const titleBlock = page.locator('h1.p-novel__title + .bunkodeck-title');
  await expect(titleBlock).toHaveText('譯文：1:title');
  expect(await titleBlock.evaluate((element) => getComputedStyle(element).textAlign)).toBe(
    'center',
  );
  expect(await titleBlock.evaluate((element) => getComputedStyle(element).fontSize)).toBe('27px');
  await expectReducedTitleGap(titleSource, '20px');
  expect(
    await titleBlock.evaluate((element) =>
      (element as HTMLElement).style.getPropertyValue('--bd-title-margin-end'),
    ),
  ).toBe('20px');
  await expect
    .poll(() => titleBlock.evaluate((element) => getComputedStyle(element).marginBlockEnd))
    .toBe('20px');
  const titleBox = await titleBlock.boundingBox();
  const paragraphBox = await page
    .locator('.p-novel__text .bunkodeck-translation')
    .first()
    .boundingBox();
  if (titleBox === null || paragraphBox === null) {
    throw new Error('missing bounding box');
  }
  expect(Math.abs(titleBox.x - paragraphBox.x)).toBeLessThan(1);
});

// FR-VIEW-02, TR-126, UI-37, UI-71: a vertical-writing title uses logical block-end spacing.
test('TestRunEpisode_VerticalTitle_Started_LogicalMarginRelocated', async ({
  extensionContext,
}) => {
  const html = kakuyomuEpisodeHtml(['一段落。']).replace(
    '</head>',
    `<style>
      .widget-episodeHeader { writing-mode: vertical-rl; }
      .widget-episodeHeader h1 {
        writing-mode: vertical-rl;
        margin-block-end: 30px;
        font-size: 24px;
        line-height: 30px;
      }
    </style></head>`,
  );
  await seedStorage(extensionContext, {
    settings,
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, { url: kakuyomuUrl, html });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect.poll(() => progress(extensionContext, tabId)).toBe('2/2/idle');

  const titleSource = page.locator('.widget-episodeHeader h1');
  const titleBlock = page.locator('.widget-episodeHeader .bunkodeck-title');
  await expect(titleBlock).toHaveText('譯文：2:title');
  await expectReducedTitleGap(titleSource, '30px');
  expect(
    await titleBlock.evaluate((element) =>
      (element as HTMLElement).style.getPropertyValue('--bd-title-margin-end'),
    ),
  ).toBe('30px');
  await expect
    .poll(() => titleBlock.evaluate((element) => getComputedStyle(element).marginBlockEnd))
    .toBe('30px');
  expect(await titleBlock.evaluate((element) => getComputedStyle(element).writingMode)).toBe(
    'vertical-rl',
  );
});

// FR-TRANS-03, FR-TRANS-15, FR-TRANS-10, FR-TRANS-13, TR-10, TR-12, TR-13, TR-92: a Kakuyomu ruby episode title
// translates with its reading, the work title carries its reading but is never sent,
// and the translated title block follows the original title.
test('TestRunEpisode_KakuyomuRubyTitle_Started_ShapedTitleTranslatedWorkTitleExcluded', async ({
  extensionContext,
}) => {
  const rubyHtml = kakuyomuEpisodeHtml(['一段落。'])
    .replace(
      '<p id="contentMain-header-workTitle">作品名</p>',
      '<p id="contentMain-header-workTitle">作品<ruby>強敵<rt>とも</rt></ruby></p>',
    )
    .replace('<h1>第一話</h1>', '<h1>第一話<ruby>強敵<rt>とも</rt></ruby></h1>');
  await seedStorage(extensionContext, {
    settings,
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, { url: kakuyomuUrl, html: rubyHtml });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect.poll(() => progress(extensionContext, tabId)).toBe('2/2/idle');
  const titleBlock = page.locator('.widget-episodeHeader .bunkodeck-translation');
  await expect(titleBlock).toHaveCount(1);
  await expect(titleBlock).toHaveText('譯文：2:title');
  await expect(page.locator('.widget-episodeHeader h1')).toContainText('強敵');
  await expect(page.locator('.widget-episodeHeader h1 rt')).toHaveText('とも');
  const calls = await providerCalls(extensionContext);
  expect(calls.some((call) => (call.body ?? '').includes('第一話強敵（とも）'))).toBe(true);
  for (const call of calls) {
    expect(call.body ?? '').not.toContain('作品強敵（とも）');
  }
});

// FR-TRANS-03, FR-TRANS-15, FR-TRANS-10, FR-TRANS-13, TR-103, TR-104, TR-12, TR-92: a Narou ruby episode title and work title
// shape with their readings, the title is translated and the work title is never sent.
test('TestRunEpisode_NarouRubyTitles_Started_TitleTranslatedWorkTitleExcluded', async ({
  extensionContext,
}) => {
  const narouUrl = 'https://ncode.syosetu.com/n1234ab/1/';
  const narouHtml = `<!doctype html>
<html lang="ja">
  <head><meta charset="utf-8" /><title>測試作品</title></head>
  <body>
    <main>
      <div class="c-announce"><a href="/n1234ab">作品<ruby>強敵<rt>とも</rt></ruby></a></div>
      <h1 class="p-novel__title">第一話<ruby>強敵<rt>とも</rt></ruby></h1>
      <div class="p-novel__body">
        <div class="p-novel__text"><p>一段落。</p></div>
      </div>
    </main>
  </body>
</html>`;
  await seedStorage(extensionContext, {
    settings,
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, { url: narouUrl, html: narouHtml });
  const tabId = await tabIdOf(extensionContext, narouUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(2);
  await expect
    .poll(async () => (await sessionState(extensionContext, tabId)).state.phase)
    .toBe('idle');
  const titleBlock = page.locator('h1.p-novel__title + .bunkodeck-translation');
  await expect(titleBlock).toHaveText('譯文：1:title');
  const calls = await providerCalls(extensionContext);
  expect(calls.some((call) => (call.body ?? '').includes('第一話強敵（とも）'))).toBe(true);
  for (const call of calls) {
    expect(call.body ?? '').not.toContain('作品強敵（とも）');
  }
});

// FR-TRANS-03, FR-TRANS-15, FR-TRANS-10, FR-TRANS-13, TR-103, TR-104, TR-12, TR-92: a Narou short story uses its shared
// h1 title as the episode title, translates its ruby reading, and places the block after it.
test('TestRunEpisode_NarouShortStoryRubyTitle_Started_TitleTranslated', async ({
  extensionContext,
}) => {
  const shortUrl = 'https://ncode.syosetu.com/n1234ab/';
  const shortHtml = `<!doctype html>
<html lang="ja">
  <head><meta charset="utf-8" /><title>測試作品</title></head>
  <body>
    <main>
      <h1 class="p-novel__title">作品<ruby>強敵<rt>とも</rt></ruby></h1>
      <div class="p-novel__body">
        <div class="p-novel__text"><p>一行目。</p></div>
      </div>
    </main>
  </body>
</html>`;
  await seedStorage(extensionContext, {
    settings,
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, { url: shortUrl, html: shortHtml });
  const tabId = await tabIdOf(extensionContext, shortUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(2);
  await expect
    .poll(async () => (await sessionState(extensionContext, tabId)).state.phase)
    .toBe('idle');
  const titleBlock = page.locator('h1.p-novel__title + .bunkodeck-translation');
  await expect(titleBlock).toHaveText('譯文：n1234ab:title');
  const calls = await providerCalls(extensionContext);
  expect(calls.some((call) => (call.body ?? '').includes('作品強敵（とも）'))).toBe(true);
});
