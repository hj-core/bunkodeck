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
    { id: '202:0', parts: [{ kind: 'text', text: '太郎は扉を開けた。' }] },
    { id: '202:1', parts: [{ kind: 'ruby', base: '強敵', reading: 'とも' }] },
    { id: '202:2', parts: [{ kind: 'text', text: 'そして、<終わり>&"' }] },
  ],
};

const translation: StoredTranslation = {
  version: 3,
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  sourceFingerprint: null,
  paragraphs: [
    { id: '202:1', text: '勁敵（好友）' },
    { id: '202:0', text: '太郎打開了門。' },
  ],
  translatedBy: { provider: 'opencode-go', model: 'm1' },
  updatedAtMs: 1,
};

const formats: ExportFormat[] = ['html', 'markdown'];

// FR-EXPORT-01, FR-EXPORT-03, TR-29, TR-39: both formats hold the title, the URL, the text and the notice.
test.each(formats)('TestExportEpisode_%s_Exported_HoldsTitleUrlTextNotice', (format) => {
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
test('TestExportEpisode_HtmlMetacharacters_Exported_Escaped', () => {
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

// FR-EXPORT-02, TR-29, TR-30: the URL is text, and the export embeds no resource and no control.
test.each(formats)('TestExportEpisode_%s_Exported_UrlAsTextNoControlOrResource', (format) => {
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
test.each(formats)('TestExportEpisode_%s_Exported_UrlWithoutQueryOrHash', (format) => {
  const file = exportEpisode(episode, translation, format, `${url}#section`);
  expect(file).toContain('https://kakuyomu.jp/works/101/episodes/202');
  expect(file).not.toContain('ref=a');
  expect(file).not.toContain('b=c');
  expect(file).not.toContain('#section');
});

// FR-EXPORT-02, TR-29: an unparsable URL still loses its query and hash.
test('TestExportEpisode_MalformedUrl_Exported_WithoutQueryOrHash', () => {
  const html = exportEpisode(episode, translation, 'html', 'not a url?token=x#section');
  expect(html).toContain('not a url');
  expect(html).not.toContain('token=x');
  expect(html).not.toContain('#section');
});

// FR-EXPORT-02, TR-30: the canonical URL is still escaped as text.
test('TestExportEpisode_UrlWithMetacharacter_Exported_Escaped', () => {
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
