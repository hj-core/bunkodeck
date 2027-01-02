import { expect, test } from 'vitest';
import type { Episode, ExportFormat, StoredTranslation } from '@/domain/translation';
import { copy } from '@/ui/copy';
import { exportEpisode } from './episode-file';

const url = 'https://kakuyomu.jp/works/101/episodes/202?ref=a&b=c';

const episode: Episode = {
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  workTitle: '作品名',
  episodeTitle: { id: '202:title', section: 'title', text: '第一話' },
  preface: [],
  body: [
    { id: '202:body:0', section: 'body', text: '太郎は扉を開けた。' },
    { id: '202:body:1', section: 'body', text: '強敵（とも）' },
    { id: '202:body:2', section: 'body', text: 'そして、<終わり>&"' },
  ],
  afterword: [],
  sourceFingerprint: '0123456789abcdef',
};

const translation: StoredTranslation = {
  version: 5,
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  translatedBy: { provider: 'opencode-go', model: 'm1' },
  episodeTitle: '第一話の訳',
  paragraphs: [
    { id: '202:body:1', text: '勁敵（好友）' },
    { id: '202:body:0', text: '太郎打開了門。' },
  ],
  sourceFingerprint: null,
  updatedAtMs: 1,
};

const formatCases: Array<[string, ExportFormat]> = [
  ['HTML', 'html'],
  ['Markdown', 'markdown'],
];

// FR-EXPORT-01, FR-EXPORT-06, FR-EXPORT-03, TR-29, TR-39: both formats hold the titles, the URL, the text and the notice.
test.each(formatCases)('TestExportEpisode_%s_Exported_HoldsTitleURLTextNotice', (_case, format) => {
  const file = exportEpisode(episode, translation, format, url);
  expect(file).toContain('作品名');
  expect(file).toContain('第一話');
  expect(file.match(/kakuyomu\.jp/g)).toHaveLength(1);
  expect(file.indexOf('作品名')).toBeLessThan(file.indexOf('kakuyomu.jp'));
  expect(file.indexOf('kakuyomu.jp')).toBeLessThan(file.indexOf('太郎は扉を開けた。'));
  expect(file).toContain('太郎打開了門。');
  expect(file).toContain('強敵（とも）');
  expect(file).toContain('勁敵（好友）');
  expect(file).toContain(copy.personalUse);
});

const headingCases: Array<[string, ExportFormat, string]> = [
  ['HTMLTitle', 'html', '<title>第一話</title>'],
  ['HTMLWorkHeading', 'html', '<h1>作品名</h1>'],
  ['HTMLEpisodeHeading', 'html', '<h2>第一話</h2>'],
  ['MarkdownWorkHeading', 'markdown', '# 作品名'],
  ['MarkdownEpisodeHeading', 'markdown', '## 第一話'],
];

// FR-EXPORT-06, TR-29, UI-34, UI-69: both formats use the work-title and episode-title headings.
test.each(headingCases)(
  'TestExportEpisodeHeading_%s_Exported_MatchesExpected',
  (_case, format, expected) => {
    expect(exportEpisode(episode, translation, format, url)).toContain(expected);
  },
);

const fallbackCases: Array<[string, ExportFormat, string]> = [
  ['HTMLTitle', 'html', '<title>第一話</title>'],
  ['HTMLWorkHeading', 'html', '<h1>101</h1>'],
  ['MarkdownWorkHeading', 'markdown', '# 101\n'],
];

// FR-EXPORT-06, TR-29: a blank work title falls back to the work ID in both formats.
test.each(fallbackCases)(
  'TestExportEpisodeFallback_%sBlankWorkTitle_Exported_WorkID',
  (_case, format, expected) => {
    const blank = { ...episode, workTitle: '   ' };
    expect(exportEpisode(blank, translation, format, url)).toContain(expected);
  },
);

// TR-29, TR-76: a paragraph with no stored translation is exported as its Japanese text.
test('TestExportEpisode_NoTranslation_Exported_SourceOnly', () => {
  const untranslated: StoredTranslation = { ...translation, episodeTitle: '', paragraphs: [] };
  const html = exportEpisode(episode, untranslated, 'html', url);
  expect(html).toContain('太郎は扉を開けた。');
  expect(html.match(/太郎は扉を開けた。/g)).toHaveLength(1);
  expect(html).not.toContain('太郎打開了門。');
  expect(html).not.toContain('勁敵（好友）');
  expect(exportEpisode(episode, untranslated, 'markdown', url)).not.toContain('太郎打開了門。');
});

// FR-EXPORT-02, TR-30: the HTML escapes every text node, the URL included.
test('TestExportEpisode_HTMLMetacharacters_Exported_Escaped', () => {
  const marked: Episode = {
    ...episode,
    workTitle: '<作品>',
    episodeTitle: { ...episode.episodeTitle, text: '<第一話>' },
  };
  const markedTranslation: StoredTranslation = {
    ...translation,
    paragraphs: [{ id: '202:body:0', text: '<譯文>&"' }],
  };
  const html = exportEpisode(marked, markedTranslation, 'html', url);
  expect(html).toContain('&lt;作品&gt;');
  expect(html).toContain('&lt;第一話&gt;');
  expect(html).toContain('&lt;譯文&gt;&amp;&quot;');
  expect(html).toContain('https://kakuyomu.jp/works/101/episodes/202');
  expect(html).not.toContain('<終わり>');
});

// FR-EXPORT-08, TR-29, UI-75: the HTML embeds a style that distinguishes translations from sources.
test('TestExportEpisode_HTML_Exported_TranslationDistinguished', () => {
  const html = exportEpisode(episode, translation, 'html', url);
  const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
  expect(style.trim()).not.toBe('');
  expect(html.indexOf('<style>')).toBeLessThan(html.indexOf('</head>'));
  expect(html).toContain('太郎は扉を開けた。');
  expect(html).toContain('太郎打開了門。');
  expect(html.indexOf('太郎は扉を開けた。')).toBeLessThan(html.indexOf('太郎打開了門。'));
});

// FR-EXPORT-08, TR-29, UI-69: Markdown writes each translation as a blockquote with every line prefixed.
test('TestExportEpisode_MultilineTranslation_Exported_BlockquoteLines', () => {
  const multiline: StoredTranslation = {
    ...translation,
    paragraphs: [{ id: '202:body:0', text: '一行目\n二行目' }],
  };
  const markdown = exportEpisode(episode, multiline, 'markdown', url);
  expect(markdown).toContain('\n> 一行目\n> 二行目\n');
  expect(markdown).not.toContain('\n一行目\n二行目\n');
});

// FR-EXPORT-08, TR-29, UI-69: Markdown blockquote prefixes lines split by a bare CR.
test('TestExportEpisode_MultilineCRTranslation_Exported_BlockquoteLines', () => {
  const multiline: StoredTranslation = {
    ...translation,
    paragraphs: [{ id: '202:body:0', text: '一行目\r二行目' }],
  };
  const markdown = exportEpisode(episode, multiline, 'markdown', url);
  expect(markdown).toContain('\n> 一行目\n> 二行目\n');
});

// FR-EXPORT-04, TR-29, TR-76: a blank source paragraph exports no translation, and its source stays.
test('TestExportEpisode_BlankSource_Exported_NoTranslation', () => {
  const withBlank: Episode = {
    ...episode,
    body: [...episode.body, { id: '202:body:3', section: 'body', text: '   ' }],
  };
  const blankTranslation: StoredTranslation = {
    ...translation,
    paragraphs: [...translation.paragraphs, { id: '202:body:3', text: '空白的譯文' }],
  };
  const html = exportEpisode(withBlank, blankTranslation, 'html', url);
  expect(html).toContain('   ');
  expect(html).not.toContain('空白的譯文');
  expect(html.match(/太郎打開了門。/g)).toHaveLength(1);
  expect(html.match(/勁敵（好友）/g)).toHaveLength(1);
  const markdown = exportEpisode(withBlank, blankTranslation, 'markdown', url);
  expect(markdown.split('\n')).not.toContain('   ');
  expect(markdown).not.toContain('空白的譯文');
  expect(markdown).toContain('> 第一話の訳');
  expect(markdown.split('\n').filter((line) => line.startsWith('> '))).toHaveLength(3);
});

// FR-EXPORT-02, TR-29, TR-30, TR-124: the URL is text, and the export embeds no resource and no control.
test.each(formatCases)(
  'TestExportEpisode_%s_Exported_URLAsTextNoControlOrResource',
  (_case, format) => {
    const file = exportEpisode(episode, translation, format, url);
    expect(file).not.toMatch(/<(img|script|link|iframe)/i);
    expect(file).not.toMatch(/src=/);
    expect(file).not.toMatch(/<(a\s|button|input)/i);
    expect(file).not.toMatch(/href=/);
    expect(file).not.toMatch(/\]\(/);
    expect(file.toLowerCase()).not.toContain('cookie');
    expect(file.toLowerCase()).not.toContain('token');
  },
);

// FR-EXPORT-02, TR-29: the exported URL drops the query and the hash.
test.each(formatCases)('TestExportEpisode_%s_Exported_URLWithoutQueryOrHash', (_case, format) => {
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
  const wrapped: Episode = {
    ...episode,
    workTitle: '作品\n名',
    episodeTitle: { ...episode.episodeTitle, text: '第一話\n第二話' },
  };
  const markdown = exportEpisode(wrapped, translation, 'markdown', url);
  expect(markdown.split('\n')[0]).toBe('# 作品 名');
  expect(markdown.split('\n')[4]).toBe('## 第一話 第二話');
});

// TR-29: the paragraphs follow the episode order, each translation after its own source.
test('TestExportEpisode_Paragraphs_Exported_InDocumentOrder', () => {
  const markdown = exportEpisode(episode, translation, 'markdown', url);
  expect(markdown.indexOf('太郎は扉を開けた。')).toBeLessThan(markdown.indexOf('太郎打開了門。'));
  expect(markdown.indexOf('太郎打開了門。')).toBeLessThan(markdown.indexOf('強敵（とも）'));
  expect(markdown.indexOf('強敵（とも）')).toBeLessThan(markdown.indexOf('勁敵（好友）'));
});

// FR-EXPORT-06, TR-29, TR-30, UI-34, UI-69: the translated title sits immediately after the
// original title heading in both formats while the original title and headings stay unchanged.
test.each([
  ['HTML', 'html'],
  ['Markdown', 'markdown'],
] as const)('TestExportEpisode_%sTitle_Exported_PlacedAfterOriginal', (_case, format) => {
  const file = exportEpisode(episode, translation, format, url);
  expect(file).toContain('第一話');
  expect(file).toContain('第一話の訳');
  expect(file).toContain('作品名');
  if (format === 'html') {
    expect(file).toContain('<title>第一話</title>');
    expect(file).toContain(
      '<h1>作品名</h1>\n<p class="source-url">https://kakuyomu.jp/works/101/episodes/202</p>\n<h2>第一話</h2>\n<p class="translation" lang="zh-Hant">第一話の訳</p>',
    );
  } else {
    expect(file).toContain(
      '# 作品名\n\nhttps://kakuyomu.jp/works/101/episodes/202\n\n## 第一話\n\n> 第一話の訳',
    );
  }
});

const omittedTitleCases: Array<[string, ExportFormat, string]> = [
  ['HTMLEmpty', 'html', ''],
  ['HTMLBlank', 'html', '   '],
  ['MarkdownEmpty', 'markdown', ''],
  ['MarkdownBlank', 'markdown', '   '],
];

// FR-EXPORT-04, TR-76, UI-34, UI-69: an empty or blank translated title emits no title-translation block.
test.each(omittedTitleCases)(
  'TestExportEpisode_%sTitle_Exported_NoTitleBlock',
  (_case, format, title) => {
    const file = exportEpisode(episode, { ...translation, episodeTitle: title }, format, url);
    expect(file).toContain('第一話');
    expect(file).not.toContain('第一話の訳');
    if (format === 'html') {
      expect(file).toContain(
        '<h1>作品名</h1>\n<p class="source-url">https://kakuyomu.jp/works/101/episodes/202</p>\n<h2>第一話</h2>',
      );
    } else {
      expect(file).toContain('# 作品名\n\nhttps://kakuyomu.jp/works/101/episodes/202\n\n## 第一話');
    }
  },
);

// FR-EXPORT-04, TR-76, UI-34, UI-69: a blank source title emits no title-translation block and keeps the source heading.
test('TestExportEpisode_TitleBlankSource_Exported_NoTitleBlock', () => {
  const blankSource: Episode = {
    ...episode,
    episodeTitle: { ...episode.episodeTitle, text: '   ' },
  };
  const html = exportEpisode(blankSource, translation, 'html', url);
  expect(html).not.toContain('第一話の訳');
  expect(html).toContain(
    '<h1>作品名</h1>\n<p class="source-url">https://kakuyomu.jp/works/101/episodes/202</p>\n<h2>   </h2>',
  );
  const markdown = exportEpisode(blankSource, translation, 'markdown', url);
  expect(markdown).not.toContain('第一話の訳');
  expect(markdown).toContain('# 作品名\n\nhttps://kakuyomu.jp/works/101/episodes/202\n\n## ');
});

// FR-EXPORT-06, TR-29, TR-30: the HTML escapes the translated title text.
test('TestExportEpisode_TitleHTMLMetacharacters_Exported_Escaped', () => {
  const marked: StoredTranslation = { ...translation, episodeTitle: '<標題>&"' };
  const html = exportEpisode(episode, marked, 'html', url);
  expect(html).toContain(
    '<p class="source-url">https://kakuyomu.jp/works/101/episodes/202</p>\n<h2>第一話</h2>\n<p class="translation" lang="zh-Hant">&lt;標題&gt;&amp;&quot;</p>',
  );
  expect(html).not.toContain('<標題>');
});

// FR-TRANS-15, FR-EXPORT-06, TR-29, UI-34, UI-69: a shaped ruby reading in the work and episode
// titles appears unchanged in both export formats.
test.each([
  ['HTML', 'html'],
  ['Markdown', 'markdown'],
] as const)('TestExportEpisode_%sTitleRuby_Exported_Unchanged', (_case, format) => {
  const rubyEpisode: Episode = {
    ...episode,
    workTitle: '作品名強敵（とも）',
    episodeTitle: { ...episode.episodeTitle, text: '第一話強敵（とも）' },
  };
  const file = exportEpisode(rubyEpisode, translation, format, url);
  expect(file).toContain('作品名強敵（とも）');
  expect(file).toContain('第一話強敵（とも）');
  if (format === 'html') {
    expect(file).toContain('<title>第一話強敵（とも）</title>');
    expect(file).toContain('<h1>作品名強敵（とも）</h1>');
    expect(file).toContain('<h2>第一話強敵（とも）</h2>');
  } else {
    expect(file).toContain('# 作品名強敵（とも）');
    expect(file).toContain('## 第一話強敵（とも）');
  }
});

// FR-EXPORT-08, TR-29, TR-76, UI-69: a multiline translated title uses the blockquote prefix on every line.
test('TestExportEpisode_TitleMultilineTranslation_Exported_BlockquoteLines', () => {
  const multilineTitle: StoredTranslation = {
    ...translation,
    episodeTitle: '一行目\n二行目',
  };
  const markdown = exportEpisode(episode, multilineTitle, 'markdown', url);
  expect(markdown).toContain('## 第一話\n\n> 一行目\n> 二行目\n');
  expect(markdown).not.toContain('\n一行目\n二行目\n');
});

/** Builds the base episode with optional preface and afterword sections. */
function sectionedEpisode(preface: boolean, afterword: boolean): Episode {
  return {
    ...episode,
    preface: preface ? [{ id: '202:preface:0', section: 'preface', text: '前書き。' }] : [],
    afterword: afterword ? [{ id: '202:afterword:0', section: 'afterword', text: '後書き。' }] : [],
  };
}

/** Builds the base translation with optional preface and afterword translations. */
function sectionedTranslation(preface: boolean, afterword: boolean): StoredTranslation {
  return {
    ...translation,
    paragraphs: [
      ...(preface ? [{ id: '202:preface:0', text: '前書きの訳。' }] : []),
      ...translation.paragraphs,
      ...(afterword ? [{ id: '202:afterword:0', text: '後書きの訳。' }] : []),
    ],
  };
}

const sectionDividerCases: Array<[string, boolean, boolean, number]> = [
  ['Neither', false, false, 0],
  ['PrefaceOnly', true, false, 1],
  ['AfterwordOnly', false, true, 1],
  ['Both', true, true, 2],
];

// FR-EXPORT-07, TR-29, UI-34, UI-69; C-80, C-81, C-82: present sections emit headings; only the notice uses ---.
test.each(sectionDividerCases)(
  'TestExportEpisode_%sSections_Exported_HeadingsAndNoticeDivider',
  (_case, preface, afterword, htmlDividers) => {
    const fileEpisode = sectionedEpisode(preface, afterword);
    const fileTranslation = sectionedTranslation(preface, afterword);
    const html = exportEpisode(fileEpisode, fileTranslation, 'html', url);
    const markdown = exportEpisode(fileEpisode, fileTranslation, 'markdown', url);
    expect(html.match(/<hr>/g) ?? []).toHaveLength(htmlDividers + 1);
    expect(html).toContain(`<hr>\n<p class="notice" lang="zh-Hant">`);
    expect(markdown.split('\n').filter((line) => line === '---')).toHaveLength(1);
    expect(markdown).toContain(`\n---\n\n${copy.personalUse}`);
    expect(markdown).toContain(`### ${copy.bodyHeading}`);
    expect(markdown.includes(`### ${copy.prefaceHeading}`)).toBe(preface);
    expect(markdown.includes(`### ${copy.afterwordHeading}`)).toBe(afterword);
    if (preface) {
      expect(html.indexOf('前書き。')).toBeLessThan(html.indexOf('太郎は扉を開けた。'));
      expect(markdown.indexOf('前書き。')).toBeLessThan(markdown.indexOf('太郎は扉を開けた。'));
      expect(html).toContain('前書きの訳。');
      expect(markdown).toContain('> 前書きの訳。');
    }
    if (afterword) {
      expect(html.indexOf('太郎は扉を開けた。')).toBeLessThan(html.indexOf('後書き。'));
      expect(markdown.indexOf('太郎は扉を開けた。')).toBeLessThan(markdown.indexOf('後書き。'));
      expect(html).toContain('後書きの訳。');
      expect(markdown).toContain('> 後書きの訳。');
    }
  },
);

// FR-EXPORT-07, TR-29, UI-34, UI-69; C-80, C-81, C-82: section headings replace Markdown section dividers.
test('TestExportEpisode_BothSections_Exported_SectionHeadingsAndDividers', () => {
  const fileEpisode = sectionedEpisode(true, true);
  const fileTranslation = sectionedTranslation(true, true);
  const html = exportEpisode(fileEpisode, fileTranslation, 'html', url);
  expect(html).toContain(
    '<p class="translation" lang="zh-Hant">前書きの訳。</p>\n<hr>\n<p class="source">太郎は扉を開けた。',
  );
  expect(html).toContain(
    '<p class="source">そして、&lt;終わり&gt;&amp;&quot;</p>\n<hr>\n<p class="source">後書き。</p>',
  );
  const markdown = exportEpisode(fileEpisode, fileTranslation, 'markdown', url);
  expect(markdown).toContain(
    '### 前書き\n\n前書き。\n\n> 前書きの訳。\n\n### 本文\n\n太郎は扉を開けた。',
  );
  expect(markdown).toContain('\n\n### 後書き\n\n後書き。\n\n> 後書きの訳。');
});

// TR-29, TR-76, UI-34, UI-69; C-80, C-81, C-82: an old record without section translations exports their sources only under headings.
test('TestExportEpisode_OldRecordMissingSections_Exported_SourceOnlyWithHeadingsAndDividers', () => {
  const fileEpisode = sectionedEpisode(true, true);
  const html = exportEpisode(fileEpisode, translation, 'html', url);
  const markdown = exportEpisode(fileEpisode, translation, 'markdown', url);
  expect(html.match(/<hr>/g) ?? []).toHaveLength(3);
  expect(html).toContain('<p class="source">前書き。</p>');
  expect(html).toContain('<p class="source">後書き。</p>');
  expect(html).not.toContain('前書きの訳。');
  expect(html).not.toContain('後書きの訳。');
  expect(markdown.split('\n').filter((line) => line === '---')).toHaveLength(1);
  expect(markdown).toContain('### 前書き\n\n前書き。\n\n### 本文\n\n太郎は扉を開けた。');
  expect(markdown).toContain('\n\n### 後書き\n\n後書き。\n');
  expect(markdown).not.toContain('> 前書きの訳。');
  expect(markdown).not.toContain('> 後書きの訳。');
});

// FR-EXPORT-04, TR-29, TR-76, UI-34, UI-69; C-80, C-81, C-82: blank section sources keep their headings and sources but carry no translation.
test('TestExportEpisode_BlankSectionSources_Exported_SourcesOnlyWithHeadingsAndDividers', () => {
  const fileEpisode: Episode = {
    ...sectionedEpisode(true, true),
    preface: [{ id: '202:preface:0', section: 'preface', text: '   ' }],
    afterword: [{ id: '202:afterword:0', section: 'afterword', text: '   ' }],
  };
  const fileTranslation = sectionedTranslation(true, true);
  const html = exportEpisode(fileEpisode, fileTranslation, 'html', url);
  const markdown = exportEpisode(fileEpisode, fileTranslation, 'markdown', url);
  expect(html.match(/<hr>/g) ?? []).toHaveLength(3);
  expect(html).toContain('<p class="source">   </p>');
  expect(html).not.toContain('前書きの訳。');
  expect(html).not.toContain('後書きの訳。');
  expect(markdown.split('\n').filter((line) => line === '---')).toHaveLength(1);
  expect(markdown).toContain('### 前書き');
  expect(markdown).toContain('### 本文');
  expect(markdown).toContain('### 後書き');
  expect(markdown).not.toContain('> 前書きの訳。');
  expect(markdown).not.toContain('> 後書きの訳。');
});

// TR-29, UI-69; C-80, C-81, C-82: an empty body emits no body heading.
test('TestExportEpisode_EmptyBody_Exported_NoBodyHeading', () => {
  const prefaceOnly: Episode = {
    ...episode,
    preface: [{ id: '202:preface:0', section: 'preface', text: '前書き。' }],
    body: [],
    afterword: [],
  };
  const markdown = exportEpisode(prefaceOnly, translation, 'markdown', url);
  expect(markdown).toContain('### 前書き');
  expect(markdown).not.toContain('### 本文');
  expect(markdown).not.toContain('### 後書き');
});

// FR-TRANS-11, FR-EXPORT-09, TR-29, TR-100, UI-69, UI-75: HTML and Markdown preserve paragraph indentation; Markdown trims trailing whitespace only.
test('TestExportEpisode_IndentedParagraphs_Exported_HTMLAndMarkdownPreserved', () => {
  const indentedEpisode: Episode = {
    ...episode,
    body: [
      { id: '202:body:0', section: 'body', text: '　前書き。' },
      { id: '202:body:1', section: 'body', text: ' 二番目。' },
    ],
  };
  const indentedTranslation: StoredTranslation = {
    ...translation,
    paragraphs: [
      { id: '202:body:0', text: '　譯一' },
      { id: '202:body:1', text: ' 譯二' },
    ],
  };
  const html = exportEpisode(indentedEpisode, indentedTranslation, 'html', url);
  const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
  expect(style).toMatch(/p\.source,\s*p\.translation\s*\{[^}]*white-space:\s*(?!normal\b)[^;}]+/);
  expect(html).toContain('<p class="source">　前書き。</p>');
  expect(html).toContain('<p class="translation" lang="zh-Hant">　譯一</p>');
  expect(html).toContain('<p class="source"> 二番目。</p>');
  expect(html).toContain('<p class="translation" lang="zh-Hant"> 譯二</p>');
  const markdown = exportEpisode(indentedEpisode, indentedTranslation, 'markdown', url);
  expect(markdown).toContain('### 本文');
  expect(markdown).toContain('\n　前書き。\n\n> 　譯一\n');
  expect(markdown).toContain('\n 二番目。\n\n>  譯二\n');
});

const leadingWhitespaceCases: Array<[string, string]> = [
  ['ASCIISpace', ' '],
  ['FullWidthSpace', '　'],
  ['Tab', '\t'],
];

// FR-EXPORT-09, TR-100, UI-69: Markdown preserves leading indentation and trims trailing outer whitespace only.
test.each(leadingWhitespaceCases)(
  'TestExportEpisode_%sLeadingWhitespace_Exported_Preserved',
  (_case, indent) => {
    const indentedEpisode: Episode = {
      ...episode,
      body: [{ id: '202:body:0', section: 'body', text: `${indent}原文。  ` }],
    };
    const indentedTranslation: StoredTranslation = {
      ...translation,
      paragraphs: [{ id: '202:body:0', text: `${indent}譯文。  ` }],
    };
    const markdown = exportEpisode(indentedEpisode, indentedTranslation, 'markdown', url);
    expect(markdown).toContain(`\n${indent}原文。\n\n> ${indent}譯文。\n`);
    expect(markdown).not.toContain(`${indent}原文。  `);
    expect(markdown).not.toContain(`${indent}譯文。  `);
  },
);

const markdownEscapeCases: Array<[string, string, string]> = [
  ['Heading', '# 見出し', '\\# 見出し'],
  ['Blockquote', '> 引用', '\\> 引用'],
  ['List', '- 項目', '\\- 項目'],
  ['Emphasis', '*強調*', '\\*強調\\*'],
  ['Link', '[リンク](先)', '\\[リンク\\]\\(先\\)'],
  ['HTML', '<終わり>', '\\<終わり\\>'],
  ['Code', '`code`', '\\`code\\`'],
  ['Backslash', '\\', '\\\\'],
];

// TR-125, UI-69: CommonMark prose punctuation is escaped; fixed syntax is not.
test.each(markdownEscapeCases)(
  'TestExportEpisode_%sProse_Exported_Escaped',
  (_case, source, expected) => {
    const escapedEpisode: Episode = {
      ...episode,
      body: [{ id: '202:body:0', section: 'body', text: source }],
    };
    const escapedTranslation: StoredTranslation = {
      ...translation,
      paragraphs: [{ id: '202:body:0', text: '譯文' }],
    };
    const markdown = exportEpisode(escapedEpisode, escapedTranslation, 'markdown', url);
    expect(markdown).toContain(`\n${expected}\n\n> 譯文\n`);
    expect(markdown).toContain('https://kakuyomu.jp/works/101/episodes/202');
    expect(markdown).toContain('### 本文');
    expect(markdown).toContain(`\n---\n\n${copy.personalUse}`);
  },
);

// TR-125, UI-69: Markdown work, episode and translated titles escape punctuation.
test('TestExportEpisode_MarkdownTitles_Exported_Escaped', () => {
  const escapedEpisode: Episode = {
    ...episode,
    workTitle: '作品#1',
    episodeTitle: { ...episode.episodeTitle, text: '第一話*上' },
  };
  const escapedTranslation: StoredTranslation = { ...translation, episodeTitle: '譯題_下' };
  const markdown = exportEpisode(escapedEpisode, escapedTranslation, 'markdown', url);
  expect(markdown).toContain('# 作品\\#1\n');
  expect(markdown).toContain('## 第一話\\*上\n');
  expect(markdown).toContain('> 譯題\\_下\n');
});

const indentationEscapeCases: Array<[string, string, string]> = [
  ['OneSpace', ' # 見出し', ' \\# 見出し'],
  ['ThreeSpaces', '   # 見出し', '   \\# 見出し'],
  ['FourSpaces', '    # 見出し', '    # 見出し'],
  ['Tab', '\t# 見出し', '\t# 見出し'],
  ['FullWidthSpace', '　# 見出し', '　\\# 見出し'],
];

// TR-125, UI-69: indented-code-block lines stay unescaped; paragraph indentation stays escaped.
test.each(indentationEscapeCases)(
  'TestExportEpisode_%sIndent_Exported_EscapedOutsideCodeBlock',
  (_case, source, expected) => {
    const fileEpisode: Episode = {
      ...episode,
      body: [{ id: '202:body:0', section: 'body', text: source }],
    };
    const fileTranslation: StoredTranslation = { ...translation, paragraphs: [] };
    const markdown = exportEpisode(fileEpisode, fileTranslation, 'markdown', url);
    expect(markdown).toContain(`\n${expected}\n`);
  },
);

// TR-125, UI-69: indented translation lines inside a blockquote stay unescaped.
test('TestExportEpisode_BlockquoteIndentedCode_Exported_Unescaped', () => {
  const fileEpisode: Episode = {
    ...episode,
    body: [{ id: '202:body:0', section: 'body', text: '原文。' }],
  };
  const fileTranslation: StoredTranslation = {
    ...translation,
    paragraphs: [{ id: '202:body:0', text: '    *譯文* [先]' }],
  };
  const markdown = exportEpisode(fileEpisode, fileTranslation, 'markdown', url);
  expect(markdown).toContain('\n>     *譯文* [先]\n');
  expect(markdown).not.toContain('\\*譯文');
  expect(markdown).not.toContain('\\[先');
});

// TR-125, UI-69: an indented line continuing a paragraph is escaped; after a blank line it is code.
test('TestExportEpisode_InternalIndentedLine_Exported_ParagraphAndCodeRules', () => {
  const fileEpisode: Episode = {
    ...episode,
    body: [{ id: '202:body:0', section: 'body', text: '一行目\n    # 二行目\n\n    > 三行目' }],
  };
  const fileTranslation: StoredTranslation = { ...translation, paragraphs: [] };
  const markdown = exportEpisode(fileEpisode, fileTranslation, 'markdown', url);
  expect(markdown).toContain('\n一行目\n    \\# 二行目\n\n    > 三行目\n');
});

// TR-125, UI-69: an indented code block ends at a nonblank line with less than four columns.
test('TestExportEpisode_IndentedCodeEnd_Exported_NextLineEscaped', () => {
  const fileEpisode: Episode = {
    ...episode,
    body: [{ id: '202:body:0', section: 'body', text: '    # 一\n    *二*\n# 三' }],
  };
  const fileTranslation: StoredTranslation = { ...translation, paragraphs: [] };
  const markdown = exportEpisode(fileEpisode, fileTranslation, 'markdown', url);
  expect(markdown).toContain('\n    # 一\n    *二*\n\\# 三\n');
});

// UI-38, UI-72, UI-73, UI-75: HTML carries viewport/color-scheme metadata, language attributes and a reading stylesheet.
test('TestExportEpisode_HTML_Exported_ReadingMetadataAndStyle', () => {
  const html = exportEpisode(episode, translation, 'html', url);
  expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
  expect(html).toContain('<meta name="color-scheme" content="light dark">');
  const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
  expect(style).toMatch(/color-scheme:\s*light dark/);
  expect(style).toMatch(/@media \(prefers-color-scheme: dark\)/);
  expect(style).toMatch(/max-inline-size:\s*[^;}]+/);
  expect(style).toMatch(/line-height:\s*[^;}]+/);
  const fontFamily = /font-family:\s*([^;}]+)/.exec(style)?.[1] ?? '';
  expect(fontFamily).toMatch(/sans-serif/);
  expect(fontFamily).toMatch(/JP|TC|PingFang|JhengHei/);
  expect(style).toMatch(/p\.source,\s*p\.translation\s*\{[^}]*white-space:\s*(?!normal\b)[^;}]+/);
  expect(style).toMatch(/p\.translation\s*\{[^}]*border-inline-start:\s*[^;]*currentColor[^;]*/);
  expect(style).toMatch(/p\.translation\s*\{[^}]*margin-block:\s*[^;}]+/);
  expect(style).toMatch(/p\.translation\s*\{[^}]*padding-inline-start:\s*[^;}]+/);
  expect(style).not.toMatch(/@media print/);
  expect(style).not.toMatch(/url\(|@import|box-shadow|gradient/i);
});

// UI-38: translation paragraphs and the personal-use notice carry zh-Hant.
test('TestExportEpisode_HTML_Exported_TranslationAndNoticeLanguage', () => {
  const html = exportEpisode(episode, translation, 'html', url);
  expect(html).toContain('<html lang="ja">');
  expect(html.match(/<p class="translation" lang="zh-Hant">/g)).toHaveLength(3);
  expect(html).not.toMatch(/<p class="translation">/);
  expect(html).toContain(`<p class="notice" lang="zh-Hant">${copy.personalUse}</p>`);
});

// UI-74: every HTML divider uses the double-line border with block margins and single newlines.
test('TestExportEpisode_HTMLDividers_Exported_DoubleLineWithSingleNewlines', () => {
  const html = exportEpisode(
    sectionedEpisode(true, true),
    sectionedTranslation(true, true),
    'html',
    url,
  );
  const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
  expect(style).toMatch(/hr\s*\{[^}]*border:\s*0/);
  expect(style).toMatch(/hr\s*\{[^}]*border-block-start:\s*[^;]*double[^;]*/);
  expect(style).toMatch(/hr\s*\{[^}]*block-size:\s*0/);
  expect(style).toMatch(/hr\s*\{[^}]*margin-block:\s*[^;}]+/);
  expect(html.match(/<hr>/g)).toHaveLength(3);
  expect(html).not.toMatch(/\n\n<hr>/);
  expect(html).not.toMatch(/<hr>\n\n/);
});

// FR-EXPORT-03, TR-29, UI-34, UI-69; C-16: HTML uses <hr> and Markdown uses --- before the personal-use notice.
test('TestExportEpisode_Notice_Exported_SeparatorBeforeNotice', () => {
  const html = exportEpisode(episode, translation, 'html', url);
  expect(html).toContain(`<hr>\n<p class="notice" lang="zh-Hant">${copy.personalUse}</p>`);
  const markdown = exportEpisode(episode, translation, 'markdown', url);
  expect(markdown).toContain(`\n---\n\n${copy.personalUse}`);
});
