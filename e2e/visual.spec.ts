import type { Page } from '@playwright/test';
import { expect, optionsPage, test } from './fixtures';
import {
  installProviderMock,
  kakuyomuEpisodeHtml,
  openEpisode,
  openPopup,
  seedStorage,
  sendToTab,
  tabIdOf,
} from './harness';

const kakuyomuUrl = 'https://kakuyomu.jp/works/1/episodes/2';
const apiKey = 'sk-test-0123456789';

/** The custom properties of one page, by token name. */
async function readTokens(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    const tokens: Record<string, string> = {};
    for (const name of ['text', 'muted', 'border', 'surface', 'background', 'accent', 'danger']) {
      tokens[name] = style.getPropertyValue(`--bd-${name}`).trim();
    }
    for (const name of ['xs', 'sm', 'md', 'lg']) {
      tokens[`space-${name}`] = style.getPropertyValue(`--bd-space-${name}`).trim();
    }
    tokens.radius = style.getPropertyValue('--bd-radius').trim();
    tokens.controlHeight = style.getPropertyValue('--bd-control-height').trim();
    return tokens;
  });
}

/** The computed type of the body and of the first control. */
async function readType(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const body = getComputedStyle(document.body);
    const button = document.querySelector('button');
    if (button === null) {
      throw new Error('missing control');
    }
    const control = getComputedStyle(button);
    return {
      family: body.fontFamily,
      size: body.fontSize,
      lineHeight: body.lineHeight,
      controlSize: control.fontSize,
      controlHeight: control.minHeight,
    };
  });
}

/** Every element matching the selector that carries a shadow, filter or background image. */
async function decorations(page: Page, selector: string): Promise<string[]> {
  return page.evaluate((root) => {
    const offenders: string[] = [];
    for (const element of document.querySelectorAll(root)) {
      const style = getComputedStyle(element);
      if (style.boxShadow !== 'none') {
        offenders.push(`${element.tagName}: shadow`);
      }
      if (style.textShadow !== 'none') {
        offenders.push(`${element.tagName}: text shadow`);
      }
      if (style.filter.includes('drop-shadow')) {
        offenders.push(`${element.tagName}: filter`);
      }
      if (style.backgroundImage !== 'none') {
        offenders.push(`${element.tagName}: image`);
      }
    }
    return offenders;
  }, selector);
}

/** A colour token of a page, resolved to its computed form. */
async function resolvedColor(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('div');
    probe.style.color = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    document.body.append(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, token);
}

/** A spacing token of a page, resolved to its computed length. */
async function resolvedSpace(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('div');
    probe.style.marginBlockStart = getComputedStyle(document.documentElement)
      .getPropertyValue(name)
      .trim();
    document.body.append(probe);
    const value = getComputedStyle(probe).marginBlockStart;
    probe.remove();
    return value;
  }, token);
}

// UI-01, UI-02, UI-04, UI-16, UI-49, TR-48: the popup and the options page share their tokens
// and type scale without decoration, and in-page blocks share spacing, source font size and
// host colour with specificity above a host paragraph rule.
test('TestVisualSystem_SurfacesAndInPage_Read_SharedInvariants', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-go', model: 'mock-model' },
      defaultStyle: null,
    },
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
    'catalog:kakuyomu:101': {
      version: 3,
      site: 'kakuyomu',
      workId: '101',
      name: '作品一',
      style: null,
      terms: [],
      notes: null,
      updatedAtMs: 1,
    },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const html = kakuyomuEpisodeHtml(['一番目', '二番目']).replace(
    '<div class="widget-episodeBody">',
    '<div class="widget-episodeBody" style="font-size: 21px">',
  );
  const page = await openEpisode(extensionContext, { url: kakuyomuUrl, html });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(3);
  await expect
    .poll(async () => {
      const state = (await sendToTab(extensionContext, tabId, { type: 'readSessionState' })) as {
        state: { phase: string };
      };
      return state.state.phase;
    })
    .toBe('idle');

  const popup = await openPopup(extensionContext, { target: page });
  const options = await optionsPage(extensionContext, { hash: '#catalog/kakuyomu/101' });
  await expect(popup.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect(options.locator('main')).toHaveAttribute('aria-busy', 'false');
  const editorDialog = options
    .locator('dialog[open]')
    .filter({ has: options.getByRole('heading', { name: '詞彙表' }) });
  await expect(editorDialog).toBeVisible();
  await editorDialog.getByRole('button', { name: '刪除', exact: true }).click();
  await expect(options.locator('dialog[open]')).toHaveCount(2);

  for (const scheme of ['light', 'dark'] as const) {
    await popup.emulateMedia({ colorScheme: scheme });
    await options.emulateMedia({ colorScheme: scheme });
    expect(await readTokens(popup)).toEqual(await readTokens(options));
    expect(await readType(popup)).toEqual(await readType(options));
    for (const surface of [popup, options]) {
      expect(await decorations(surface, 'main, main *')).toEqual([]);
      expect(await surface.locator('main img, main svg, main picture').count()).toBe(0);
    }
    expect(await decorations(options, 'dialog[open], dialog[open] *')).toEqual([]);
    expect(
      await options.locator('dialog[open] img, dialog[open] svg, dialog[open] picture').count(),
    ).toBe(0);
  }

  await options.emulateMedia({ colorScheme: 'light' });
  const lightBorder = await resolvedColor(options, '--bd-border');
  const spaceXs = await resolvedSpace(options, '--bd-space-xs');
  const spaceSm = await resolvedSpace(options, '--bd-space-sm');

  const block = page.locator('.widget-episodeBody .bunkodeck-translation').first();
  const source = page.locator('.widget-episodeBody p:not(.bunkodeck-translation)').first();
  expect(await block.evaluate((element) => getComputedStyle(element).fontSize)).toBe(
    await source.evaluate((element) => getComputedStyle(element).fontSize),
  );
  await expect
    .poll(async () => block.evaluate((element) => getComputedStyle(element).marginBlockStart))
    .toBe(spaceXs);
  expect(await block.evaluate((element) => getComputedStyle(element).paddingInlineStart)).toBe(
    spaceSm,
  );
  expect(await decorations(page, '.bunkodeck-translation, .bunkodeck-refused')).toEqual([]);

  const setHostColour = (colour: string) =>
    page.evaluate((value) => {
      const body = document.querySelector('.widget-episodeBody');
      if (body === null) {
        throw new Error('missing body');
      }
      (body as HTMLElement).style.color = value;
    }, colour);
  const borderColour = () =>
    block.evaluate((element) => getComputedStyle(element).borderInlineStartColor);
  await setHostColour('rgb(200, 30, 30)');
  const firstBorder = await borderColour();
  expect(firstBorder).not.toBe(lightBorder);
  await setHostColour('rgb(30, 30, 200)');
  const hostDrivenBorder = await borderColour();
  expect(hostDrivenBorder).not.toBe(firstBorder);

  await page.addStyleTag({
    content: `.widget-episodeBody p {
      border-inline-start-color: rgb(1, 2, 3);
      margin-block-start: 99px;
      padding-inline-start: 99px;
    }`,
  });
  expect(await borderColour()).toBe(hostDrivenBorder);
  await expect
    .poll(async () => block.evaluate((element) => getComputedStyle(element).marginBlockStart))
    .toBe(spaceXs);
  expect(await block.evaluate((element) => getComputedStyle(element).paddingInlineStart)).toBe(
    spaceSm,
  );
});

// UI-01, UI-02, UI-18, UI-23: the popup and options page expose a top-level heading and section headings.
test('TestVisualSystem_Headings_Opened_ExposeHeadingStructure', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-go', model: 'mock-model' },
      defaultStyle: null,
    },
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    html: kakuyomuEpisodeHtml(['一番目']),
  });
  const popup = await openPopup(extensionContext, { target: page });
  const options = await optionsPage(extensionContext);
  await expect(popup.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect(options.locator('main')).toHaveAttribute('aria-busy', 'false');

  await expect(popup.getByRole('heading', { level: 1, name: 'BunkoDeck' })).toBeVisible();
  await expect(options.getByRole('heading', { level: 1, name: 'BunkoDeck' })).toBeVisible();
  for (const name of ['顯示模式', '模型', '翻譯', '譯文規則', '儲存空間', '設定']) {
    await expect(popup.getByRole('heading', { level: 2, name })).toBeVisible();
  }
  for (const name of [
    '預設顯示模式',
    '預設模型',
    'API 金鑰',
    '預設翻譯風格',
    '譯文規則',
    '儲存空間',
  ]) {
    await expect(options.getByRole('heading', { level: 2, name })).toBeVisible();
  }
});
