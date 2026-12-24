import { readFileSync } from 'node:fs';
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

/** Every element under the selector that carries a shadow, a filter or a background image. */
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
      for (const pseudo of ['::before', '::after']) {
        const decorated = getComputedStyle(element, pseudo);
        if (decorated.backgroundImage !== 'none' || decorated.boxShadow !== 'none') {
          offenders.push(`${element.tagName}${pseudo}: decoration`);
        }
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

// NFR-UI-01: the popup and the options page share the token set, the type scale in
// both colour schemes, and no decoration.
test('TestThemeCSS_PopupAndOptions_Compared_SharedTokensAndType', async ({ extensionContext }) => {
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    html: kakuyomuEpisodeHtml(['一番目']),
  });
  const popup = await openPopup(extensionContext, { target: page });
  const options = await optionsPage(extensionContext);
  await expect(popup.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect(options.locator('main')).toHaveAttribute('aria-busy', 'false');

  for (const scheme of ['light', 'dark'] as const) {
    await popup.emulateMedia({ colorScheme: scheme });
    await options.emulateMedia({ colorScheme: scheme });
    expect(await readTokens(popup)).toEqual(await readTokens(options));
    expect(await readType(popup)).toEqual(await readType(options));
    for (const surface of [popup, options]) {
      expect(await decorations(surface, '*')).toEqual([]);
      await expect(surface.locator('img, svg, picture')).toHaveCount(0);
      const alertStyle = await surface.evaluate(() => {
        const probe = document.createElement('p');
        probe.className = 'error';
        probe.textContent = 'x';
        document.body.append(probe);
        const style = getComputedStyle(probe);
        const result = { animation: style.animationName, transition: style.transitionDuration };
        probe.remove();
        return result;
      });
      expect(alertStyle).toEqual({ animation: 'none', transition: '0s' });
    }
  }
});

// FR-UI-03, NFR-UI-01, TR-48: the in-page block takes the shared spacing and its source's
// font size, its rule follows the host page's colour, and motion adds no card chrome.
test('TestInPageStyle_InPageBlocks_Styled_HostAdaptiveAndSourceSized', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-go', model: 'mock-model' },
      defaultStyle: null,
    },
    'key:opencode-go': apiKey,
    'keyHint:opencode-go': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const html = kakuyomuEpisodeHtml(['一番目', '二番目']).replace(
    '<div class="widget-episodeBody">',
    '<div class="widget-episodeBody" style="font-size: 21px">',
  );
  const page = await openEpisode(extensionContext, { url: kakuyomuUrl, html });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(2);
  await expect
    .poll(async () => {
      const state = (await sendToTab(extensionContext, tabId, { type: 'readSessionState' })) as {
        state: { phase: string };
      };
      return state.state.phase;
    })
    .toBe('idle');

  const options = await optionsPage(extensionContext);
  await options.emulateMedia({ colorScheme: 'light' });
  const lightBorder = await resolvedColor(options, '--bd-border');
  const spaceXs = await resolvedSpace(options, '--bd-space-xs');
  const spaceSm = await resolvedSpace(options, '--bd-space-sm');

  const block = page.locator('.bunkodeck-translation').first();
  const source = page.locator('.widget-episodeBody p:not(.bunkodeck-translation)').first();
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
  // The rule colour follows the host's colour, not the extension's palette.
  await setHostColour('rgb(200, 30, 30)');
  const firstBorder = await borderColour();
  expect(firstBorder).not.toBe(lightBorder);
  await setHostColour('rgb(30, 30, 200)');
  expect(await borderColour()).not.toBe(firstBorder);

  // A host rule of the same shape does not override the in-page rule.
  await page.addStyleTag({
    content: `.widget-episodeBody p {
      border-inline-start: 3px solid rgb(1, 2, 3);
      margin-block: 3rem;
      padding-inline-start: 3rem;
    }`,
  });
  expect(await block.evaluate((element) => getComputedStyle(element).borderInlineStartWidth)).toBe(
    '2px',
  );
  expect(await borderColour()).not.toBe('rgb(1, 2, 3)');
  await expect
    .poll(async () => block.evaluate((element) => getComputedStyle(element).marginBlockStart))
    .toBe(spaceXs);
  expect(await block.evaluate((element) => getComputedStyle(element).paddingInlineStart)).toBe(
    spaceSm,
  );
  expect(await block.evaluate((element) => getComputedStyle(element).fontSize)).toBe(
    await source.evaluate((element) => getComputedStyle(element).fontSize),
  );
  const motionStyle = await block.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      background: style.backgroundColor,
      radius: style.borderTopLeftRadius,
      shadow: style.boxShadow,
      transition: style.transitionDuration,
    };
  });
  expect(motionStyle.background).toBe('rgba(0, 0, 0, 0)');
  expect(motionStyle.radius).toBe('0px');
  expect(motionStyle.shadow).toBe('none');
  expect(motionStyle.transition).toContain('0.18s');
  const css = readFileSync(
    new URL('../.output/chrome-mv3/content-scripts/content.css', import.meta.url),
    'utf8',
  );
  expect(css).toContain('@starting-style');
  expect(css).toContain('bunkodeck-leaving');
  expect(css).toContain('prefers-reduced-motion');
  expect(
    await decorations(page, '.bunkodeck, .bunkodeck *, .bunkodeck-translation, .bunkodeck-refused'),
  ).toEqual([]);
});
