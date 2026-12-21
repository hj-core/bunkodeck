import { fileURLToPath } from 'node:url';
import type { BrowserContext, Worker } from '@playwright/test';
import { expect, test } from './fixtures';

const kakuyomuFixture = fileURLToPath(new URL('./fixtures/kakuyomu-episode.html', import.meta.url));
const kakuyomuUrl = 'https://kakuyomu.jp/works/1/episodes/2';
const translationKey = 'translation:kakuyomu:1:2';
const secret = 'sk-secret-e2e-9876';

/** The stored translation the test exports. */
const stored = {
  version: 3,
  site: 'kakuyomu',
  workId: '1',
  episodeId: '2',
  sourceFingerprint: null,
  paragraphs: [
    { id: '2:0', text: 'これは測試訳です。' },
    { id: '2:1', text: '二番目の訳です。' },
  ],
  translatedBy: { provider: 'opencode-go', model: 'm1' },
  updatedAtMs: 1,
};

/** The extension's service worker, or a failure. */
function workerOf(context: BrowserContext): Worker {
  const worker = context.serviceWorkers()[0];
  if (worker === undefined) {
    throw new Error('Missing service worker');
  }
  return worker;
}

/** Seeds a stored translation and a key in the extension storage. */
async function seed(context: BrowserContext): Promise<void> {
  await workerOf(context).evaluate(
    async (values) => {
      const { chrome } = globalThis as unknown as {
        chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void> } } };
      };
      await chrome.storage.local.set(values);
    },
    { [translationKey]: stored, 'key:opencode-go': secret },
  );
}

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
  await seed(extensionContext);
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
    expect(file?.text).toContain('匯出內容僅供個人閱讀使用。');
    expect(file?.text).not.toContain(secret);
  }
  expect(html?.text).not.toMatch(/<(img|script|link|iframe)/i);
  expect(html?.text).not.toMatch(/<(a\s|button|input)/i);
  expect(html?.text).not.toMatch(/src=|href=/);
});
