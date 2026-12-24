import { expect, test } from 'vitest';
import type { Episode, ExportFormat, StoredTranslation } from '@/domain/translation';
import { copy } from '@/ui/copy';
import { exportEpisode } from './episode-file';

const url = 'https://kakuyomu.jp/works/101/episodes/202?ref=a&b=c';

const episode: Episode = {
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  title: '第一話',
  paragraphs: [
    { id: '202:0', text: '太郎は扉を開けた。' },
    { id: '202:1', text: '強敵（とも）' },
    { id: '202:2', text: 'そして、<終わり>&"' },
  ],
  sourceFingerprint: '0123456789abcdef',
};

const translation: StoredTranslation = {
  version: 3,
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  translatedBy: { provider: 'opencode-go', model: 'm1' },
  paragraphs: [
    { id: '202:1', text: '勁敵（好友）' },
    { id: '202:0', text: '太郎打開了門。' },
  ],
  sourceFingerprint: null,
  updatedAtMs: 1,
};

const formats: ExportFormat[] = ['html', 'markdown'];

// FR-EXPORT-01, FR-EXPORT-03, TR-29, TR-39: both formats hold the title, the URL, the text and the notice.
test.each(formats)('TestExportEpisode_%s_Exported_HoldsTitleURLTextNotice', (format) => {
  const file = exportEpisode(episode, translation, format, url);
  expect(file).toContain('第一話');
  expect(file.match(/kakuyomu\.jp/g)).toHaveLength(1);
  expect(file.indexOf('第一話')).toBeLessThan(file.indexOf('kakuyomu.jp'));
  expect(file.indexOf('kakuyomu.jp')).toBeLessThan(file.indexOf('太郎は扉を開けた。'));
  expect(file).toContain('太郎打開了門。');
  expect(file).toContain('強敵（とも）');
  expect(file).toContain('勁敵（好友）');
  expect(file).toContain(copy.personalUse);
});

// FR-EXPORT-01: a paragraph with no stored translation is exported as its Japanese text.
test('TestExportEpisode_NoTranslation_Exported_SourceOnly', () => {
  const untranslated: StoredTranslation = { ...translation, paragraphs: [] };
  const html = exportEpisode(episode, untranslated, 'html', url);
  expect(html).toContain('<p class="source">太郎は扉を開けた。</p>');
  expect(html).not.toContain('<p class="translation">');
  expect(exportEpisode(episode, untranslated, 'markdown', url)).not.toContain('太郎打開了門。');
});

// FR-EXPORT-02, TR-30: the HTML escapes every text node, the URL included.
test('TestExportEpisode_HTMLMetacharacters_Exported_Escaped', () => {
  const marked: Episode = { ...episode, title: '<第一話>' };
  const markedTranslation: StoredTranslation = {
    ...translation,
    paragraphs: [{ id: '202:0', text: '<譯文>&"' }],
  };
  const html = exportEpisode(marked, markedTranslation, 'html', url);
  expect(html).toContain('&lt;第一話&gt;');
  expect(html).toContain('&lt;譯文&gt;&amp;&quot;');
  expect(html).toContain('https://kakuyomu.jp/works/101/episodes/202');
  expect(html).not.toContain('<終わり>');
});

// FR-EXPORT-01, TR-29: the HTML embeds the in-page muted inline-start rule for translations.
test('TestExportEpisode_HTML_Exported_TranslationStyleEmbedded', () => {
  const html = exportEpisode(episode, translation, 'html', url);
  expect(html).toContain('<style>');
  expect(html).toContain('p.translation {');
  expect(html).toContain(
    'border-inline-start: 2px solid color-mix(in srgb, currentColor 30%, transparent);',
  );
  expect(html).toContain('margin-block: 0.25rem;');
  expect(html).toContain('padding-inline-start: 0.5rem;');
  expect(html.indexOf('<style>')).toBeLessThan(html.indexOf('</head>'));
});

// FR-EXPORT-01, TR-29: Markdown writes each translation as a blockquote with every line prefixed.
test('TestExportEpisode_MultilineTranslation_Exported_BlockquoteLines', () => {
  const multiline: StoredTranslation = {
    ...translation,
    paragraphs: [{ id: '202:0', text: '一行目\n二行目' }],
  };
  const markdown = exportEpisode(episode, multiline, 'markdown', url);
  expect(markdown).toContain('\n> 一行目\n> 二行目\n');
  expect(markdown).not.toContain('\n一行目\n二行目\n');
});

// FR-EXPORT-01, TR-29: a blank source paragraph exports no translation, and its source stays.
test('TestExportEpisode_BlankSource_Exported_NoTranslation', () => {
  const withBlank: Episode = {
    ...episode,
    paragraphs: [...episode.paragraphs, { id: '202:3', text: '   ' }],
  };
  const blankTranslation: StoredTranslation = {
    ...translation,
    paragraphs: [...translation.paragraphs, { id: '202:3', text: '空白的譯文' }],
  };
  const html = exportEpisode(withBlank, blankTranslation, 'html', url);
  expect(html).toContain('<p class="source">   </p>');
  expect(html).not.toContain('空白的譯文');
  expect(html.match(/<p class="translation">/g)).toHaveLength(2);
  const markdown = exportEpisode(withBlank, blankTranslation, 'markdown', url);
  expect(markdown).toContain('\n\n   \n\n---');
  expect(markdown).not.toContain('空白的譯文');
  expect(markdown.split('\n').filter((line) => line.startsWith('> '))).toHaveLength(2);
});

// FR-EXPORT-02, TR-29, TR-30: the URL is text, and the export embeds no resource and no control.
test.each(formats)('TestExportEpisode_%s_Exported_URLAsTextNoControlOrResource', (format) => {
  const file = exportEpisode(episode, translation, format, url);
  expect(file).not.toMatch(/<(img|script|link|iframe)/i);
  expect(file).not.toMatch(/src=/);
  expect(file).not.toMatch(/<(a\s|button|input)/i);
  expect(file).not.toMatch(/href=/);
  expect(file).not.toMatch(/\]\(/);
  expect(file.toLowerCase()).not.toContain('cookie');
  expect(file.toLowerCase()).not.toContain('token');
});

// FR-EXPORT-02, TR-29: the exported URL drops the query and the hash.
test.each(formats)('TestExportEpisode_%s_Exported_URLWithoutQueryOrHash', (format) => {
  const file = exportEpisode(episode, translation, format, `${url}#section`);
  expect(file).toContain('https://kakuyomu.jp/works/101/episodes/202');
  expect(file).not.toContain('ref=a');
  expect(file).not.toContain('b=c');
  expect(file).not.toContain('#section');
});

// FR-EXPORT-02, TR-29: an unparsable URL still loses its query and hash.
test('TestExportEpisode_MalformedURL_Exported_WithoutQueryOrHash', () => {
  const html = exportEpisode(episode, translation, 'html', 'not a url?token=x#section');
  expect(html).toContain('not a url');
  expect(html).not.toContain('token=x');
  expect(html).not.toContain('#section');
});

// FR-EXPORT-02, TR-30: the canonical URL is still escaped as text.
test('TestExportEpisode_URLWithMetacharacter_Exported_Escaped', () => {
  const html = exportEpisode(
    episode,
    translation,
    'html',
    'https://kakuyomu.jp/works/101&2/episodes/202',
  );
  expect(html).toContain('https://kakuyomu.jp/works/101&amp;2/episodes/202');
  expect(html).not.toContain('href=');
});

// TR-29: a title with a newline stays one Markdown heading.
test('TestExportEpisode_TitleWithNewline_Exported_OneHeading', () => {
  const wrapped: Episode = { ...episode, title: '第一話\n第二話' };
  const markdown = exportEpisode(wrapped, translation, 'markdown', url);
  expect(markdown.split('\n')[0]).toBe('# 第一話 第二話');
});

// TR-29: the paragraphs follow the episode order, each translation after its own source.
test('TestExportEpisode_Paragraphs_Exported_InDocumentOrder', () => {
  const markdown = exportEpisode(episode, translation, 'markdown', url);
  expect(markdown.indexOf('太郎は扉を開けた。')).toBeLessThan(markdown.indexOf('太郎打開了門。'));
  expect(markdown.indexOf('太郎打開了門。')).toBeLessThan(markdown.indexOf('強敵（とも）'));
  expect(markdown.indexOf('強敵（とも）')).toBeLessThan(markdown.indexOf('勁敵（好友）'));
});
