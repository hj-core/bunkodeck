import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test, workerOf } from './fixtures';
import { openPopup, seedStorage } from './harness';

const kakuyomuFixture = fileURLToPath(new URL('./fixtures/kakuyomu-episode.html', import.meta.url));
const kakuyomuUrl = 'https://kakuyomu.jp/works/1/episodes/2';
const translationKey = 'translation:kakuyomu:1:2';
const apiKey = 'sk-secret-e2e-9876';

/** The stored translation the test exports. */
const storedTranslation = {
  version: 4,
  site: 'kakuyomu',
  workId: '1',
  episodeId: '2',
  translatedBy: { provider: 'opencode-go', model: 'm1' },
  episodeTitle: '第一話の訳',
  paragraphs: [
    { id: '2:0', text: 'これは測試訳です。' },
    { id: '2:1', text: '二番目の訳です。' },
  ],
  sourceFingerprint: null,
  updatedAtMs: 1,
};

/** Sends ExportEpisode to the episode tab and returns its file, or null. */
async function exportTab(
  context: BrowserContext,
  format: 'html' | 'markdown',
): Promise<{ name: string; text: string } | null> {
  return workerOf(context).evaluate(
    async (request) => {
      const { chrome } = globalThis as unknown as {
        chrome: {
          tabs: {
            query(query: { url: string }): Promise<Array<{ id?: number }>>;
            sendMessage(tabId: number, message: unknown): Promise<unknown>;
          };
        };
      };
      const [tab] = await chrome.tabs.query({ url: request.url });
      if (tab?.id === undefined) {
        throw new Error('Missing episode tab');
      }
      const reply = (await chrome.tabs.sendMessage(tab.id, {
        type: 'exportEpisode',
        format: request.format,
      })) as { file: { name: string; text: string } | null };
      return reply.file;
    },
    { url: kakuyomuUrl, format },
  );
}

// FR-EXPORT-01, FR-EXPORT-02, FR-EXPORT-03, TR-29, TR-30, TR-39, UI-34; C-16:
// a stored episode exports in both formats, with its URL, no control and no key.
test('TestExport_StoredEpisode_Exported_BothFormats', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    [translationKey]: storedTranslation,
    'key:opencode': apiKey,
  });
  const page = await extensionContext.newPage();
  await page.route(kakuyomuUrl, (route) =>
    route.fulfill({ path: kakuyomuFixture, contentType: 'text/html' }),
  );
  await page.goto(kakuyomuUrl);
  await expect(page.locator('.bunkodeck')).toBeAttached();

  const html = await exportTab(extensionContext, 'html');
  const markdown = await exportTab(extensionContext, 'markdown');
  const htmlText = html?.text ?? '';
  const markdownText = markdown?.text ?? '';

  expect(html?.name).toBe('episode-kakuyomu-1-2.html');
  expect(markdown?.name).toBe('episode-kakuyomu-1-2.md');
  for (const file of [html, markdown]) {
    expect(file?.text).toContain('作品名');
    expect(file?.text).toContain('第一話');
    expect(file?.text).toContain(kakuyomuUrl);
    expect(file?.text).toContain('これはテストの段落です。');
    expect(file?.text).toContain('これは測試訳です。');
    // C-16: the personal-use notice ships with every export.
    expect(file?.text).toContain('匯出內容僅供個人閱讀使用。');
    expect(file?.text).not.toContain(apiKey);
  }
  expect(htmlText).toContain('<title>第一話</title>');
  expect(htmlText).toContain('<h1>作品名</h1>');
  expect(htmlText).toContain('<h2>第一話</h2>');
  expect(markdownText).toContain('# 作品名\n\n## 第一話');
  expect(htmlText).not.toMatch(/<(img|script|link|iframe)/i);
  expect(htmlText).not.toMatch(/<(a\s|button|input)/i);
  expect(htmlText).not.toMatch(/src=|href=/);
  // FR-EXPORT-01, TR-29, UI-34: the HTML embeds a style and orders translations after
  // their sources, and Markdown uses blockquotes.
  expect(htmlText).toContain('<style>');
  expect(htmlText.indexOf('<style>')).toBeLessThan(htmlText.indexOf('</head>'));
  const style = htmlText.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
  expect(style.trim()).not.toBe('');
  expect(htmlText.indexOf('これはテストの段落です。')).toBeLessThan(
    htmlText.indexOf('これは測試訳です。'),
  );
  expect(markdownText).toContain('> これは測試訳です。');
  expect(markdownText).toContain('> 二番目の訳です。');
});

// FR-EXPORT-01, TR-29, UI-34: without a work title, both formats fall back to the work ID.
test('TestExport_NoWorkTitle_Exported_FallsBackToWorkID', async ({ extensionContext }) => {
  const fixture = readFileSync(kakuyomuFixture, 'utf8').replace(
    '      <p id="contentMain-header-workTitle">作品名</p>\n',
    '',
  );
  await seedStorage(extensionContext, {
    [translationKey]: storedTranslation,
    'key:opencode': apiKey,
  });
  const page = await extensionContext.newPage();
  await page.route(kakuyomuUrl, (route) =>
    route.fulfill({ body: fixture, contentType: 'text/html' }),
  );
  await page.goto(kakuyomuUrl);
  await expect(page.locator('.bunkodeck')).toBeAttached();

  const html = await exportTab(extensionContext, 'html');
  const markdown = await exportTab(extensionContext, 'markdown');
  expect(html?.text).toContain('<title>第一話</title>');
  expect(html?.text).toContain('<h1>1</h1>');
  expect(markdown?.text.startsWith('# 1\n')).toBe(true);
});

// FR-EXPORT-01, FR-EXPORT-04, TR-29, TR-76, UI-34: a blank source paragraph exports no translation in either format.
test('TestExport_BlankSourceParagraph_Exported_NoTranslation', async ({ extensionContext }) => {
  const fixture = readFileSync(kakuyomuFixture, 'utf8').replace(
    '<p id="p3">＊＊＊</p>',
    '<p id="p3">＊＊＊</p>\n        <p id="p4">   </p>',
  );
  await seedStorage(extensionContext, {
    [translationKey]: {
      ...storedTranslation,
      paragraphs: [...storedTranslation.paragraphs, { id: '2:3', text: '空白的段落譯文。' }],
    },
    'key:opencode': apiKey,
  });
  const page = await extensionContext.newPage();
  await page.route(kakuyomuUrl, (route) =>
    route.fulfill({ body: fixture, contentType: 'text/html' }),
  );
  await page.goto(kakuyomuUrl);
  await expect(page.locator('.bunkodeck')).toBeAttached();

  const html = await exportTab(extensionContext, 'html');
  const markdown = await exportTab(extensionContext, 'markdown');

  expect(html?.text).toContain('これはテストの段落です。');
  expect(html?.text).toContain('二番目の段落です。');
  expect(html?.text).toContain('＊＊＊');
  expect(html?.text.match(/これは測試訳です。/g)).toHaveLength(1);
  expect(html?.text.match(/二番目の訳です。/g)).toHaveLength(1);
  expect(html?.text).not.toContain('空白的段落譯文。');
  expect(markdown?.text).not.toContain('空白的段落譯文。');
  expect(markdown?.text.split('\n').filter((line) => line.startsWith('> '))).toHaveLength(2);
});

/** Opens the episode page from the fixture. */
async function openEpisodePage(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.route(kakuyomuUrl, (route) =>
    route.fulfill({ path: kakuyomuFixture, contentType: 'text/html' }),
  );
  await page.goto(kakuyomuUrl);
  await expect(page.locator('.bunkodeck')).toBeAttached();
  return page;
}

// FR-EXPORT-01, FR-EXPORT-03, FR-EXPORT-05, TR-31, TR-32, TR-78, UI-19;
// C-06, C-07, C-16: without a stored translation the controls are disabled and C-16 is hidden.
test('TestExportEpisode_NoStoredTranslation_Opened_DisabledWithoutNotice', async ({
  extensionContext,
}) => {
  const page = await openEpisodePage(extensionContext);
  const popup = await openPopup(extensionContext, { target: page });

  await expect(popup.getByRole('button', { name: '匯出 HTML' })).toBeDisabled();
  await expect(popup.getByRole('button', { name: '匯出 Markdown' })).toBeDisabled();
  await expect(popup.getByText('匯出內容僅供個人閱讀使用。')).toHaveCount(0);
});

// FR-EXPORT-01, FR-EXPORT-03, FR-EXPORT-05, TR-31, TR-32, TR-39, TR-78, UI-19;
// C-06, C-07, C-16: a stored translation enables the controls, shows C-16, and
// downloads a file that carries it.
test('TestExportEpisode_StoredTranslation_Opened_EnabledWithNoticeAndDownload', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    [translationKey]: storedTranslation,
    'key:opencode': apiKey,
  });
  const page = await openEpisodePage(extensionContext);
  const popup = await openPopup(extensionContext, { target: page });

  await expect(popup.getByRole('button', { name: '匯出 HTML' })).toBeEnabled();
  await expect(popup.getByRole('button', { name: '匯出 Markdown' })).toBeEnabled();
  await expect(popup.getByText('匯出內容僅供個人閱讀使用。')).toBeVisible();

  const started = popup.waitForEvent('download');
  await popup.getByRole('button', { name: '匯出 HTML' }).click();
  const download = await started;
  expect(download.suggestedFilename()).toBe('episode-kakuyomu-1-2.html');
  const text = readFileSync(await download.path(), 'utf8');
  expect(text).toContain('作品名');
  expect(text).toContain('第一話');
  expect(text).toContain('これは測試訳です。');
  expect(text).toContain('匯出內容僅供個人閱讀使用。');
  expect(text).not.toContain(apiKey);

  const startedMarkdown = popup.waitForEvent('download');
  await popup.getByRole('button', { name: '匯出 Markdown' }).click();
  const markdown = await startedMarkdown;
  expect(markdown.suggestedFilename()).toBe('episode-kakuyomu-1-2.md');
  const markdownText = readFileSync(await markdown.path(), 'utf8');
  expect(markdownText).toContain('作品名');
  expect(markdownText).toContain('第一話');
  expect(markdownText).toContain('これは測試訳です。');
  expect(markdownText).toContain('匯出內容僅供個人閱讀使用。');
  expect(markdownText).not.toContain(apiKey);
});
