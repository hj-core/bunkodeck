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
  version: 3,
  site: 'kakuyomu',
  workId: '1',
  episodeId: '2',
  translatedBy: { provider: 'opencode-go', model: 'm1' },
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

// FR-EXPORT-01 to FR-EXPORT-03: a stored episode exports in both formats, with its URL, no control and no key.
test('TestExport_StoredEpisode_Exported_BothFormats', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    [translationKey]: storedTranslation,
    'key:opencode-go': apiKey,
  });
  const page = await extensionContext.newPage();
  await page.route(kakuyomuUrl, (route) =>
    route.fulfill({ path: kakuyomuFixture, contentType: 'text/html' }),
  );
  await page.goto(kakuyomuUrl);
  await expect(page.locator('.bunkodeck')).toBeAttached();

  const html = await exportTab(extensionContext, 'html');
  const markdown = await exportTab(extensionContext, 'markdown');

  expect(html?.name).toBe('episode-kakuyomu-1-2.html');
  expect(markdown?.name).toBe('episode-kakuyomu-1-2.md');
  for (const file of [html, markdown]) {
    expect(file?.text).toContain('第一話');
    expect(file?.text).toContain(kakuyomuUrl);
    expect(file?.text).toContain('これはテストの段落です。');
    expect(file?.text).toContain('これは測試訳です。');
    // C-16: the personal-use notice ships with every export.
    expect(file?.text).toContain('匯出內容僅供個人閱讀使用。');
    expect(file?.text).not.toContain(apiKey);
  }
  expect(html?.text).not.toMatch(/<(img|script|link|iframe)/i);
  expect(html?.text).not.toMatch(/<(a\s|button|input)/i);
  expect(html?.text).not.toMatch(/src=|href=/);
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

// FR-EXPORT-01, FR-EXPORT-03, TR-31: without a stored translation the controls are
// disabled and C-16 is hidden.
test('TestExportEpisode_NoStoredTranslation_Opened_DisabledWithoutNotice', async ({
  extensionContext,
}) => {
  const page = await openEpisodePage(extensionContext);
  const popup = await openPopup(extensionContext, { target: page });

  await expect(popup.getByRole('button', { name: '匯出 HTML' })).toBeDisabled();
  await expect(popup.getByRole('button', { name: '匯出 Markdown' })).toBeDisabled();
  await expect(popup.getByText('匯出內容僅供個人閱讀使用。')).toHaveCount(0);
});

// FR-EXPORT-01, FR-EXPORT-03, TR-31, TR-39: a stored translation enables the
// controls, shows C-16, and downloads a file that carries it.
test('TestExportEpisode_StoredTranslation_Opened_EnabledWithNoticeAndDownload', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    [translationKey]: storedTranslation,
    'key:opencode-go': apiKey,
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
  expect(text).toContain('第一話');
  expect(text).toContain('これは測試訳です。');
  expect(text).toContain('匯出內容僅供個人閱讀使用。');
  expect(text).not.toContain(apiKey);

  const startedMarkdown = popup.waitForEvent('download');
  await popup.getByRole('button', { name: '匯出 Markdown' }).click();
  const markdown = await startedMarkdown;
  expect(markdown.suggestedFilename()).toBe('episode-kakuyomu-1-2.md');
  const markdownText = readFileSync(await markdown.path(), 'utf8');
  expect(markdownText).toContain('第一話');
  expect(markdownText).toContain('これは測試訳です。');
  expect(markdownText).toContain('匯出內容僅供個人閱讀使用。');
  expect(markdownText).not.toContain(apiKey);
});
