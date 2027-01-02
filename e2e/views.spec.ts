import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  installProviderMock,
  kakuyomuEpisodeHtml,
  openEpisode,
  openPopup,
  releaseProviderGate,
  seedStorage,
  sendToTab,
  tabIdOf,
  waitForProviderCalls,
} from './harness';

const kakuyomuUrl = 'https://kakuyomu.jp/works/1/episodes/2';
const narouUrl = 'https://ncode.syosetu.com/n1234ab/1/';
const narouFixture = readFileSync(
  fileURLToPath(new URL('./fixtures/narou-episode.html', import.meta.url)),
  'utf8',
);
const verticalUrl = 'https://kakuyomu.jp/works/3/episodes/4';
const apiKey = 'sk-test-0123456789';
const viewLabels = ['雙語', '僅譯文', '僅原文'] as const;

/** A rectangle in page coordinates. */
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Whether two rectangles intersect. */
function overlaps(left: Box, right: Box): boolean {
  return (
    left.x < right.x + right.width &&
    right.x < left.x + left.width &&
    left.y < right.y + right.height &&
    right.y < left.y + left.height
  );
}

/** Asserts a locator is shown or hidden. */
async function expectShown(locator: Locator, shown: boolean): Promise<void> {
  if (shown) {
    await expect(locator).toBeVisible();
  } else {
    await expect(locator).toBeHidden();
  }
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

/** Opens an episode, translates it fully, and returns the page and tab. */
async function runEpisode(
  context: BrowserContext,
  url: string,
  html: string,
  paragraphs: number,
): Promise<{ page: Page; tabId: number }> {
  await seedKeyAndModel(context);
  await installProviderMock(context, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(context, { url, html });
  const tabId = await tabIdOf(context, url);
  await sendToTab(context, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(paragraphs + 1);
  await expect
    .poll(async () => {
      const state = (await sendToTab(context, tabId, { type: 'readSessionState' })) as {
        state: { phase: string };
      };
      return state.state.phase;
    })
    .toBe('idle');
  return { page, tabId };
}

/**
 * Clicks one view and asserts the pressed state of the group and the shown
 * text of the title, every source and every translation.
 */
async function expectView(
  page: Page,
  popup: Page,
  label: (typeof viewLabels)[number],
  sourceShown: boolean,
  blockShown: boolean,
  paragraphs: number,
): Promise<void> {
  await popup.getByRole('button', { name: label }).click();
  for (const name of viewLabels) {
    await expect(popup.getByRole('button', { name })).toHaveAttribute(
      'aria-pressed',
      String(name === label),
    );
  }
  const titleSource = page.locator('.widget-episodeHeader h1');
  const titleBlock = page.locator('.widget-episodeHeader .bunkodeck-translation');
  await expect(titleSource).toContainText('第一話');
  await expect(titleBlock).toHaveCount(1);
  await expect(titleBlock).toHaveClass(/bunkodeck-title/);
  await expect(titleBlock).toHaveText('譯文：2:title');
  await expectShown(titleBlock, blockShown);
  await expectShown(titleSource, sourceShown);
  const blocks = page.locator('.widget-episodeBody .bunkodeck-translation');
  const sources = page.locator('.widget-episodeBody p:not(.bunkodeck-translation)');
  await expect(blocks).toHaveCount(paragraphs);
  await expect(sources).toHaveCount(paragraphs);
  for (let index = 0; index < paragraphs; index += 1) {
    const block = blocks.nth(index);
    const source = sources.nth(index);
    await expect(block).toBeAttached();
    await expect(block).toHaveText(`譯文：2:body:${index}`);
    await expect(source).toBeAttached();
    await expectShown(block, blockShown);
    await expectShown(source, sourceShown);
  }
}

// FR-VIEW-01, FR-VIEW-04, TR-40: each view shows and hides its text, and the translation stays in the DOM.
test('TestSetView_BilingualEpisode_Switched_ShowsAndHidesKeepsDOM', async ({
  extensionContext,
}) => {
  const { page } = await runEpisode(
    extensionContext,
    kakuyomuUrl,
    kakuyomuEpisodeHtml(['一番目', '二番目', '三番目']),
    3,
  );
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByRole('button', { name: '雙語' })).toHaveAttribute('aria-pressed', 'true');

  await expectView(page, popup, '僅譯文', false, true, 3);
  await expectView(page, popup, '僅原文', true, false, 3);
  await expectView(page, popup, '雙語', true, true, 3);
});

// FR-VIEW-01, FR-VIEW-04, TR-40, TR-48: Narou preface and afterword translations sit after their sources and follow the views.
test('TestSetView_NarouSections_Switched_ShowsAndHidesSectionBlocks', async ({
  extensionContext,
}) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, { url: narouUrl, html: narouFixture });
  const tabId = await tabIdOf(extensionContext, narouUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(6);
  await expect
    .poll(async () => {
      const response = (await sendToTab(extensionContext, tabId, { type: 'readSessionState' })) as {
        state: { phase: string };
      };
      return response.state.phase;
    })
    .toBe('idle');

  const prefaceSource = page.locator('.p-novel__text--preface p:not(.bunkodeck-translation)');
  const prefaceBlock = page.locator('.p-novel__text--preface p + .bunkodeck-translation');
  const afterwordSource = page.locator('.p-novel__text--afterword p:not(.bunkodeck-translation)');
  const afterwordBlock = page.locator('.p-novel__text--afterword p + .bunkodeck-translation');
  await expect(prefaceBlock).toHaveText('譯文：1:preface:0');
  await expect(afterwordBlock).toHaveText('譯文：1:afterword:0');
  await expect(prefaceSource).toBeVisible();
  await expect(afterwordSource).toBeVisible();

  const popup = await openPopup(extensionContext, { target: page });
  await popup.getByRole('button', { name: '僅譯文' }).click();
  await expect(prefaceSource).toBeHidden();
  await expect(prefaceBlock).toBeVisible();
  await expect(afterwordSource).toBeHidden();
  await expect(afterwordBlock).toBeVisible();

  await popup.getByRole('button', { name: '僅原文' }).click();
  await expect(prefaceSource).toBeVisible();
  await expect(prefaceBlock).toBeHidden();
  await expect(afterwordSource).toBeVisible();
  await expect(afterwordBlock).toBeHidden();

  await popup.getByRole('button', { name: '雙語' }).click();
  await expect(prefaceSource).toBeVisible();
  await expect(prefaceBlock).toBeVisible();
  await expect(afterwordSource).toBeVisible();
  await expect(afterwordBlock).toBeVisible();
});

// FR-VIEW-05, TR-110, TR-40: blank source paragraphs stay visible in every view while non-blank sources hide only in translation-only.
test('TestSetView_BlankParagraphEpisode_Switched_KeepsBlankSourceVisible', async ({
  extensionContext,
}) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    html: kakuyomuEpisodeHtml(['一番目', '<br>', '三番目']),
  });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(3);
  await expect
    .poll(async () => {
      const response = (await sendToTab(extensionContext, tabId, { type: 'readSessionState' })) as {
        state: { phase: string };
      };
      return response.state.phase;
    })
    .toBe('idle');

  const popup = await openPopup(extensionContext, { target: page });
  const titleSource = page.locator('.widget-episodeHeader h1');
  const titleBlock = page.locator('.widget-episodeHeader .bunkodeck-translation');
  const sources = page.locator('.widget-episodeBody p:not(.bunkodeck-translation)');
  const blocks = page.locator('.widget-episodeBody .bunkodeck-translation');
  const firstSource = sources.nth(0);
  const blankSource = sources.nth(1);
  const lastSource = sources.nth(2);
  await expect(sources).toHaveCount(3);
  await expect(blocks).toHaveCount(2);
  await expect(titleBlock).toHaveCount(1);

  await popup.getByRole('button', { name: '僅譯文' }).click();
  await expect(titleSource).toBeHidden();
  await expect(titleBlock).toBeVisible();
  await expect(firstSource).toBeHidden();
  await expect(blankSource).toBeVisible();
  await expect(lastSource).toBeHidden();
  await expect(blocks.nth(0)).toBeVisible();
  await expect(blocks.nth(1)).toBeVisible();

  await popup.getByRole('button', { name: '僅原文' }).click();
  await expect(titleSource).toBeVisible();
  await expect(titleBlock).toBeHidden();
  await expect(firstSource).toBeVisible();
  await expect(blankSource).toBeVisible();
  await expect(lastSource).toBeVisible();
  await expect(blocks.nth(0)).toBeHidden();
  await expect(blocks.nth(1)).toBeHidden();

  await popup.getByRole('button', { name: '雙語' }).click();
  await expect(titleSource).toBeVisible();
  await expect(titleBlock).toBeVisible();
  await expect(firstSource).toBeVisible();
  await expect(blankSource).toBeVisible();
  await expect(lastSource).toBeVisible();
  await expect(blocks.nth(0)).toBeVisible();
  await expect(blocks.nth(1)).toBeVisible();
});

// UI-51: reduced motion disables the in-page block transition.
test('TestRunEpisode_ReducedMotion_Transitions_Disabled', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    html: kakuyomuEpisodeHtml(['一番目']),
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  const blocks = page.locator('.bunkodeck-translation');
  await expect(blocks).toHaveCount(2);
  const duration = await blocks
    .first()
    .evaluate((element) => getComputedStyle(element).transitionDuration);
  expect(duration).toBe('0s');
});

// FR-VIEW-02, TR-48, UI-06, UI-16, UI-40, UI-50: the injected block inherits the writing mode, stays clear
// of its source, is selectable and carries its language and sibling place.
test('TestRunEpisode_VerticalEpisode_Injected_InheritedNonOverlappingSelectable', async ({
  extensionContext,
}) => {
  const html = kakuyomuEpisodeHtml(['一番目', '二番目']).replace(
    '<div class="widget-episodeBody">',
    '<div class="widget-episodeBody" style="writing-mode: vertical-rl">',
  );
  const { page } = await runEpisode(extensionContext, verticalUrl, html, 2);
  const source = page.locator('.widget-episodeBody p:not(.bunkodeck-translation)').first();
  const block = page.locator('.widget-episodeBody .bunkodeck-translation').first();

  expect(await source.evaluate((element) => getComputedStyle(element).writingMode)).toBe(
    'vertical-rl',
  );
  expect(await block.evaluate((element) => (element as HTMLElement).style.writingMode)).toBe('');
  expect(await block.evaluate((element) => getComputedStyle(element).writingMode)).toBe(
    'vertical-rl',
  );
  await expect(block).toHaveAttribute('lang', 'zh-Hant');
  expect(
    await source.evaluate((element) =>
      element.nextElementSibling?.classList.contains('bunkodeck-translation'),
    ),
  ).toBe(true);
  await expect(page.locator('style')).toHaveCount(0);
  await expect(
    page.locator(
      '.bunkodeck button, .bunkodeck input, .bunkodeck select, .bunkodeck textarea, .bunkodeck a, .widget-episodeBody button, .widget-episodeBody input, .widget-episodeBody select, .widget-episodeBody textarea, .widget-episodeBody a',
    ),
  ).toHaveCount(0);

  const sourceBox = await source.boundingBox();
  const blockBox = await block.boundingBox();
  if (sourceBox === null || blockBox === null) {
    throw new Error('missing bounding box');
  }
  expect(overlaps(sourceBox, blockBox)).toBe(false);

  const selected = await block.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    return selection?.toString() ?? '';
  });
  expect(selected).toBe('譯文：4:body:0');

  // A host toggle after injection is followed, because the mode is inherited.
  await page.evaluate(() => {
    const body = document.querySelector('.widget-episodeBody');
    if (body === null) {
      throw new Error('missing body');
    }
    (body as HTMLElement).style.writingMode = 'horizontal-tb';
  });
  expect(await block.evaluate((element) => getComputedStyle(element).writingMode)).toBe(
    'horizontal-tb',
  );
});

// FR-VIEW-01, FR-VIEW-04, FR-VIEW-05, TR-40, TR-43, TR-48: a stopped run leaves untranslated source paragraphs
// visible in translation-only while translated title and paragraph sources hide.
test('TestSetView_PartialStoppedRun_Switched_KeepsNoBlockSourcesVisible', async ({
  extensionContext,
}) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }], gate: true });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    html: kakuyomuEpisodeHtml([0, 1, 2, 3, 4].map(() => 'あ'.repeat(500))),
  });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await waitForProviderCalls(extensionContext, 2);
  await releaseProviderGate(extensionContext);
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(4);
  await sendToTab(extensionContext, tabId, { type: 'stopRun' });
  await expect
    .poll(async () => {
      const state = (await sendToTab(extensionContext, tabId, { type: 'readSessionState' })) as {
        state: { phase: string };
      };
      return state.state.phase;
    })
    .toBe('idle');

  const popup = await openPopup(extensionContext, { target: page });
  const titleSource = page.locator('.widget-episodeHeader h1');
  const titleBlock = page.locator('.widget-episodeHeader .bunkodeck-translation');
  const sources = page.locator('.widget-episodeBody p:not(.bunkodeck-translation)');
  const blocks = page.locator('.widget-episodeBody .bunkodeck-translation');
  await expect(sources).toHaveCount(5);
  await expect(blocks).toHaveCount(3);

  await popup.getByRole('button', { name: '僅譯文' }).click();
  await expect(titleSource).toBeHidden();
  await expect(titleBlock).toBeVisible();
  for (let index = 0; index < 5; index += 1) {
    await expectShown(sources.nth(index), index >= 3);
  }
  for (let index = 0; index < 3; index += 1) {
    await expect(blocks.nth(index)).toBeVisible();
  }
});
