import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test, workerOf } from './fixtures';
import { kakuyomuEpisodeHtml, openPopup, seedStorage } from './harness';

const kakuyomuFixture = fileURLToPath(new URL('./fixtures/kakuyomu-episode.html', import.meta.url));
const kakuyomuUrl = 'https://kakuyomu.jp/works/1/episodes/2';
const translationKey = 'translation:kakuyomu:1:2';
const narouFixture = fileURLToPath(new URL('./fixtures/narou-episode.html', import.meta.url));
const narouUrl = 'https://ncode.syosetu.com/n1234ab/1/';
const narouTranslationKey = 'translation:narou:n1234ab:1';
const apiKey = 'sk-secret-e2e-9876';

/** The stored translation the test exports. */
const storedTranslation = {
  version: 5,
  site: 'kakuyomu',
  workId: '1',
  episodeId: '2',
  translatedBy: { provider: 'opencode-go', model: 'm1' },
  episodeTitle: '第一話の訳',
  paragraphs: [
    { id: '2:body:0', text: 'これは測試訳です。' },
    { id: '2:body:1', text: '二番目の訳です。' },
  ],
  sourceFingerprint: null,
  updatedAtMs: 1,
};

/** Sends ExportEpisode to the episode tab and returns its file, or null. */
async function exportTab(
  context: BrowserContext,
  format: 'html' | 'markdown',
  url = kakuyomuUrl,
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
    { url, format },
  );
}

// FR-EXPORT-01, FR-EXPORT-06, FR-EXPORT-02, FR-EXPORT-03, TR-29, TR-30, TR-39, TR-124, UI-34, UI-38, UI-69, UI-72, UI-73, UI-74, UI-75; C-16:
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
    expect(file?.text).toContain('第一話の訳');
    expect(file?.text).toContain(kakuyomuUrl);
    expect(file?.text).toContain('これはテストの段落です。');
    expect(file?.text).toContain('これは測試訳です。');
    // C-16: the personal-use notice ships with every export.
    expect(file?.text).toContain('匯出內容僅供個人閱讀使用。');
    expect(file?.text).not.toContain(apiKey);
  }
  expect(htmlText).toContain('<html lang="ja">');
  expect(htmlText).toContain(
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
  );
  expect(htmlText).toContain('<meta name="color-scheme" content="light dark">');
  expect(htmlText).toContain('<title>第一話</title>');
  expect(htmlText).toContain(
    '<h1>作品名</h1>\n<p class="source-url">https://kakuyomu.jp/works/1/episodes/2</p>\n<h2>第一話</h2>\n<p class="translation" lang="zh-Hant">第一話の訳</p>',
  );
  expect(markdownText).toContain(
    '# 作品名\n\nhttps://kakuyomu.jp/works/1/episodes/2\n\n## 第一話\n\n> 第一話の訳',
  );
  expect(htmlText.match(/<hr>/g) ?? []).toHaveLength(1);
  expect(htmlText).toContain('<p class="notice" lang="zh-Hant">');
  expect(markdownText.split('\n').filter((line) => line === '---')).toHaveLength(1);
  expect(htmlText).not.toMatch(/<(img|script|link|iframe)/i);
  expect(htmlText).not.toMatch(/<(a\s|button|input)/i);
  expect(htmlText).not.toMatch(/src=|href=/);
  // FR-EXPORT-08, TR-29, UI-69, UI-75: the HTML embeds a style and orders translations after
  // their sources, and Markdown uses blockquotes.
  expect(htmlText).toContain('<style>');
  expect(htmlText.indexOf('<style>')).toBeLessThan(htmlText.indexOf('</head>'));
  const style = htmlText.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
  expect(style.trim()).not.toBe('');
  expect(style).toMatch(/@media \(prefers-color-scheme: dark\)/);
  expect(style).toMatch(/max-inline-size:\s*[^;}]+/);
  expect(style).toMatch(/line-height:\s*[^;}]+/);
  expect(style).toMatch(/hr\s*\{[^}]*border-block-start:\s*[^;]*double[^;]*/);
  expect(style).toMatch(/hr\s*\{[^}]*margin-block:\s*[^;}]+/);
  expect(htmlText).not.toMatch(/\n\n<hr>/);
  expect(htmlText).not.toMatch(/<hr>\n\n/);
  expect(htmlText.indexOf('これはテストの段落です。')).toBeLessThan(
    htmlText.indexOf('これは測試訳です。'),
  );
  expect(markdownText).toContain('### 本文');
  expect(markdownText).toContain('> これは測試訳です。');
  expect(markdownText).toContain('> 二番目の訳です。');
});

// FR-TRANS-11, FR-EXPORT-09, TR-29, TR-100, UI-69, UI-75: HTML and Markdown preserve paragraph indentation; Markdown trims trailing whitespace only.
test('TestExport_IndentedParagraphs_Exported_HTMLAndMarkdownPreserved', async ({
  extensionContext,
}) => {
  const indentedHtml = kakuyomuEpisodeHtml(['　前書き。', ' 二番目。']);
  const indentedTranslation = {
    ...storedTranslation,
    paragraphs: [
      { id: '2:body:0', text: '　譯一' },
      { id: '2:body:1', text: ' 譯二' },
    ],
  };
  await seedStorage(extensionContext, {
    [translationKey]: indentedTranslation,
    'key:opencode': apiKey,
  });
  const page = await extensionContext.newPage();
  await page.route(kakuyomuUrl, (route) =>
    route.fulfill({ body: indentedHtml, contentType: 'text/html' }),
  );
  await page.goto(kakuyomuUrl);
  await expect(page.locator('.bunkodeck')).toBeAttached();

  const html = await exportTab(extensionContext, 'html');
  const markdown = await exportTab(extensionContext, 'markdown');
  const htmlText = html?.text ?? '';
  const markdownText = markdown?.text ?? '';
  expect(htmlText).toMatch(
    /p\.source,\s*p\.translation\s*\{[^}]*white-space:\s*(?!normal\b)[^;}]+/,
  );
  expect(htmlText).toContain('<p class="source">　前書き。</p>');
  expect(htmlText).toContain('<p class="translation" lang="zh-Hant">　譯一</p>');
  expect(htmlText).toContain('<p class="source"> 二番目。</p>');
  expect(htmlText).toContain('<p class="translation" lang="zh-Hant"> 譯二</p>');
  expect(markdownText).toContain('### 本文');
  expect(markdownText).toContain('\n　前書き。\n\n> 　譯一\n');
  expect(markdownText).toContain('\n 二番目。\n\n>  譯二\n');
});

// FR-EXPORT-06, TR-29, UI-34, UI-69: without a work title, both formats fall back to the work ID.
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

// FR-EXPORT-04, TR-29, TR-76, UI-34, UI-69: a blank source paragraph exports no translation in either format.
test('TestExport_BlankSourceParagraph_Exported_NoTranslation', async ({ extensionContext }) => {
  const fixture = readFileSync(kakuyomuFixture, 'utf8').replace(
    '<p id="p3">＊＊＊</p>',
    '<p id="p3">＊＊＊</p>\n        <p id="p4">   </p>',
  );
  await seedStorage(extensionContext, {
    [translationKey]: {
      ...storedTranslation,
      paragraphs: [...storedTranslation.paragraphs, { id: '2:body:3', text: '空白的段落譯文。' }],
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
  expect(markdown?.text).toContain('> 第一話の訳');
  expect(markdown?.text.split('\n').filter((line) => line.startsWith('> '))).toHaveLength(3);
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

// FR-EXPORT-05, FR-EXPORT-10, TR-31, TR-32, TR-78, UI-54;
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

// FR-EXPORT-01, FR-EXPORT-03, FR-EXPORT-05, FR-EXPORT-06, TR-31, TR-32, TR-39, TR-78, UI-54;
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

// FR-EXPORT-04, TR-29, TR-76, UI-34, UI-69; C-16: an empty or blank translated title emits no
// title-translation block in either format while the original title headings stay.
test('TestExport_TitleTranslationEmptyOrBlank_Exported_NoTitleBlock', async ({
  extensionContext,
}) => {
  for (const episodeTitle of ['', '   ']) {
    await seedStorage(extensionContext, {
      [translationKey]: { ...storedTranslation, episodeTitle, paragraphs: [] },
      'key:opencode': apiKey,
    });
    const page = await openEpisodePage(extensionContext);
    const html = await exportTab(extensionContext, 'html');
    const markdown = await exportTab(extensionContext, 'markdown');
    expect(html?.text).toContain(
      '<h1>作品名</h1>\n<p class="source-url">https://kakuyomu.jp/works/1/episodes/2</p>\n<h2>第一話</h2>',
    );
    expect(html?.text).not.toContain('第一話の訳');
    expect(html?.text).not.toMatch(/<p class="translation">/);
    expect(markdown?.text).toContain(
      '# 作品名\n\nhttps://kakuyomu.jp/works/1/episodes/2\n\n## 第一話',
    );
    expect(markdown?.text).not.toContain('> 第一話の訳');
    await page.close();
  }
});

// FR-EXPORT-06, TR-29, TR-30, UI-34: the HTML escapes the translated episode title text.
test('TestExport_TitleTranslationMetacharacters_Exported_Escaped', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    [translationKey]: { ...storedTranslation, episodeTitle: '<標題>&"', paragraphs: [] },
    'key:opencode': apiKey,
  });
  await openEpisodePage(extensionContext);
  const html = await exportTab(extensionContext, 'html');
  expect(html?.text).toContain(
    '<p class="source-url">https://kakuyomu.jp/works/1/episodes/2</p>\n<h2>第一話</h2>\n<p class="translation" lang="zh-Hant">&lt;標題&gt;&amp;&quot;</p>',
  );
  expect(html?.text).not.toContain('<標題>');
});

// FR-EXPORT-06, FR-EXPORT-07, TR-29, TR-76, UI-34, UI-69: a Narou export orders preface, body and afterword with dividers and the URL before the title.
test('TestExport_NarouSections_Exported_DividedInOrder', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    [narouTranslationKey]: {
      version: 5,
      site: 'narou',
      workId: 'n1234ab',
      episodeId: '1',
      translatedBy: { provider: 'opencode-go', model: 'm1' },
      episodeTitle: '第一話の訳',
      paragraphs: [
        { id: '1:preface:0', text: '前書きの訳。' },
        { id: '1:body:0', text: '本文一の訳。' },
        { id: '1:body:1', text: '二番目の訳です。' },
        { id: '1:body:2', text: '＊＊＊' },
        { id: '1:afterword:0', text: '後書きの訳。' },
      ],
      sourceFingerprint: null,
      updatedAtMs: 1,
    },
  });
  const page = await extensionContext.newPage();
  await page.route(narouUrl, (route) =>
    route.fulfill({ path: narouFixture, contentType: 'text/html' }),
  );
  await page.goto(narouUrl);
  await expect(page.locator('.bunkodeck')).toBeAttached();

  const html = await exportTab(extensionContext, 'html', narouUrl);
  const markdown = await exportTab(extensionContext, 'markdown', narouUrl);
  const htmlText = html?.text ?? '';
  const markdownText = markdown?.text ?? '';
  expect(htmlText).toContain(
    '<h1>n1234ab</h1>\n<p class="source-url">https://ncode.syosetu.com/n1234ab/1/</p>\n<h2>第一話</h2>\n<p class="translation" lang="zh-Hant">第一話の訳</p>',
  );
  expect(htmlText.match(/<hr>/g) ?? []).toHaveLength(3);
  expect(htmlText).toContain('<p class="notice" lang="zh-Hant">');
  expect(htmlText.indexOf('これは前書きです。')).toBeLessThan(
    htmlText.indexOf('これはテストの段落です。'),
  );
  expect(htmlText.indexOf('これはテストの段落です。')).toBeLessThan(
    htmlText.indexOf('これは後書きです。'),
  );
  expect(markdownText.match(/^---$/gm) ?? []).toHaveLength(1);
  expect(markdownText).toContain(
    '### 前書き\n\nこれは前書きです。\n\n> 前書きの訳。\n\n### 本文\n\nこれはテストの段落です。',
  );
  expect(markdownText).toContain('\n\n### 後書き\n\nこれは後書きです。\n\n> 後書きの訳。');
  expect(markdownText).toContain('匯出內容僅供個人閱讀使用。');
});

// TR-29, TR-76, UI-34, UI-69: an old Narou record missing section translations exports those sources only with dividers.
test('TestExport_NarouOldRecordMissingSections_Exported_SourceOnly', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    [narouTranslationKey]: {
      version: 5,
      site: 'narou',
      workId: 'n1234ab',
      episodeId: '1',
      translatedBy: { provider: 'opencode-go', model: 'm1' },
      episodeTitle: '',
      paragraphs: [
        { id: '1:body:0', text: '本文一の訳。' },
        { id: '1:body:1', text: '二番目の訳です。' },
        { id: '1:body:2', text: '＊＊＊' },
      ],
      sourceFingerprint: null,
      updatedAtMs: 1,
    },
  });
  const page = await extensionContext.newPage();
  await page.route(narouUrl, (route) =>
    route.fulfill({ path: narouFixture, contentType: 'text/html' }),
  );
  await page.goto(narouUrl);
  await expect(page.locator('.bunkodeck')).toBeAttached();

  const html = await exportTab(extensionContext, 'html', narouUrl);
  const markdown = await exportTab(extensionContext, 'markdown', narouUrl);
  const htmlText = html?.text ?? '';
  const markdownText = markdown?.text ?? '';
  expect(htmlText.match(/<hr>/g) ?? []).toHaveLength(3);
  expect(htmlText).toContain('<p class="notice" lang="zh-Hant">');
  expect(htmlText).toContain('<p class="source">これは前書きです。</p>');
  expect(htmlText).toContain('<p class="source">これは後書きです。</p>');
  expect(htmlText).not.toContain('前書きの訳。');
  expect(htmlText).not.toContain('後書きの訳。');
  expect(htmlText).toContain('本文一の訳。');
  expect(markdownText.match(/^---$/gm) ?? []).toHaveLength(1);
  expect(markdownText).toContain(
    '### 前書き\n\nこれは前書きです。\n\n### 本文\n\nこれはテストの段落です。',
  );
  expect(markdownText).toContain('\n\n### 後書き\n\nこれは後書きです。');
  expect(markdownText).not.toContain('> 前書きの訳。');
  expect(markdownText).not.toContain('> 後書きの訳。');
});

// TR-125, UI-69: Markdown escapes prose punctuation from source and translation while keeping fixed syntax literal.
test('TestExport_MarkdownSyntaxProse_Exported_Escaped', async ({ extensionContext }) => {
  const html = kakuyomuEpisodeHtml(['# 見出し', '> 引用', '    # コード']);
  await seedStorage(extensionContext, {
    [translationKey]: {
      ...storedTranslation,
      paragraphs: [
        { id: '2:body:0', text: '*譯文*' },
        { id: '2:body:1', text: '[譯文](先)' },
        { id: '2:body:2', text: '    譯文' },
      ],
    },
    'key:opencode': apiKey,
  });
  const page = await extensionContext.newPage();
  await page.route(kakuyomuUrl, (route) => route.fulfill({ body: html, contentType: 'text/html' }));
  await page.goto(kakuyomuUrl);
  await expect(page.locator('.bunkodeck')).toBeAttached();

  const markdown = await exportTab(extensionContext, 'markdown');
  const markdownText = markdown?.text ?? '';
  expect(markdownText).toContain('\n\\# 見出し\n\n> \\*譯文\\*\n');
  expect(markdownText).toContain('\n\\> 引用\n\n> \\[譯文\\]\\(先\\)\n');
  expect(markdownText).toContain('\n    # コード\n\n>     譯文\n');
  expect(markdownText).not.toContain('\\# コード');
  expect(markdownText).toContain('### 本文');
  expect(markdownText).toContain('\n---\n\n匯出內容僅供個人閱讀使用。');
});

// FR-TRANS-15, FR-EXPORT-06, TR-29, UI-34, UI-69: a ruby-shaped work title appears unchanged
// in both export formats while the title headings stay original.
test('TestExport_RubyShapedWorkTitle_Exported_Unchanged', async ({ extensionContext }) => {
  const fixture = readFileSync(kakuyomuFixture, 'utf8').replace(
    '<p id="contentMain-header-workTitle">作品名</p>',
    '<p id="contentMain-header-workTitle">作品名<ruby>強敵<rt>とも</rt></ruby></p>',
  );
  await seedStorage(extensionContext, {
    [translationKey]: storedTranslation,
    'key:opencode': apiKey,
  });
  const page = await extensionContext.newPage();
  await page.route(kakuyomuUrl, (route) =>
    route.fulfill({ body: fixture, status: 200, contentType: 'text/html' }),
  );
  await page.goto(kakuyomuUrl);
  await expect(page.locator('.bunkodeck')).toBeAttached();
  const html = await exportTab(extensionContext, 'html');
  const markdown = await exportTab(extensionContext, 'markdown');
  expect(html?.text).toContain('<h1>作品名強敵（とも）</h1>');
  expect(html?.text).toContain('<title>第一話</title>');
  expect(html?.text).toContain('<h2>第一話</h2>');
  expect(markdown?.text).toContain('# 作品名強敵（とも）');
  expect(markdown?.text).toContain('## 第一話');
});
