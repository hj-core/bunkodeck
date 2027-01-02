// @vitest-environment happy-dom
import { expect, test } from 'vitest';
import type { SourcePart } from '@/domain/site';
import { createPageBuilder } from './fixtures/page.fixture';
import { createEpisodeReading, readSourceParts } from './reading';

/** Reads one source built from the HTML. */
function partsOf(html: string): SourcePart[] {
  const source = document.createElement('p');
  source.innerHTML = html;
  return readSourceParts(source);
}

const cases: Array<[string, string, SourcePart[]]> = [
  ['PlainText', '文章', [{ kind: 'text', text: '文章' }]],
  ['OuterWhitespace', ' 文章 ', [{ kind: 'text', text: ' 文章 ' }]],
  [
    'WhitespaceBetweenInline',
    '<span>前</span>\n<span>後</span>',
    [
      { kind: 'text', text: '前' },
      { kind: 'text', text: '\n' },
      { kind: 'text', text: '後' },
    ],
  ],
  [
    'SpaceBetweenInline',
    '<span>Hello</span> <span>world</span>',
    [
      { kind: 'text', text: 'Hello' },
      { kind: 'text', text: ' ' },
      { kind: 'text', text: 'world' },
    ],
  ],
  [
    'FullWidthSpaceBeforeRuby',
    '前　<ruby>漢字<rt>かんじ</rt></ruby>',
    [
      { kind: 'text', text: '前　' },
      { kind: 'ruby', base: '漢字', reading: 'かんじ' },
    ],
  ],
  [
    'BrBeforeRuby',
    '一<br><ruby>漢字<rt>かんじ</rt></ruby>',
    [
      { kind: 'text', text: '一' },
      { kind: 'text', text: '\n' },
      { kind: 'ruby', base: '漢字', reading: 'かんじ' },
    ],
  ],
  [
    'SpaceBetweenRubies',
    '<ruby>甲<rt>あ</rt></ruby> <ruby>乙<rt>い</rt></ruby>',
    [
      { kind: 'ruby', base: '甲', reading: 'あ' },
      { kind: 'text', text: ' ' },
      { kind: 'ruby', base: '乙', reading: 'い' },
    ],
  ],
  ['BlankLine', '<br>', [{ kind: 'text', text: '\n' }]],
  ['WhitespaceOnly', '   ', [{ kind: 'text', text: '   ' }]],
  ['RubyWithoutReading', '<ruby>漢字</ruby>', [{ kind: 'ruby', base: '漢字', reading: '' }]],
  [
    'PaddedRuby',
    '<ruby> 漢字 <rt> かんじ </rt></ruby>',
    [{ kind: 'ruby', base: ' 漢字 ', reading: ' かんじ ' }],
  ],
  [
    'WhitespaceOnlyReading',
    '<ruby>漢字<rt>   </rt></ruby>',
    [{ kind: 'ruby', base: '漢字', reading: '   ' }],
  ],
  [
    'SkipsScriptAndStyle',
    '前<script>消す</script><style>消す</style>後',
    [
      { kind: 'text', text: '前' },
      { kind: 'text', text: '後' },
    ],
  ],
  [
    'SkipsScriptAndStyleInRuby',
    '<ruby>漢<script>消す</script><style>消す</style>字<rt>かんじ</rt></ruby>',
    [{ kind: 'ruby', base: '漢字', reading: 'かんじ' }],
  ],
];

// FR-TRANS-03, FR-TRANS-15, TR-105, TR-12: the adapter reads raw parts without merging or trimming.
test.each(cases)('TestReadSourceParts_%s_Read_MatchesExpected', (_case, html, expected) => {
  expect(partsOf(html)).toEqual(expected);
});

const reading = createEpisodeReading({
  workTitle: ['.work-title'],
  shortStoryWorkTitle: ['.short-story-title'],
  episodeTitle: ['.episode-title'],
  body: '.body',
  bodyParagraph: '.body p',
});
const sectionReading = createEpisodeReading({
  workTitle: ['.work-title'],
  episodeTitle: ['.episode-title'],
  body: '.body',
  prefaceParagraph: '.preface p',
  bodyParagraph: '.body p',
  afterwordParagraph: '.afterword p',
});
const pageAt = createPageBuilder('https://example.com/');

// TR-104, TR-105, TR-12: the work title is the raw parts of the first non-empty selector match.
test('TestEpisodeReadingWorkTitle_Present_Read_RawParts', () => {
  const page = pageAt('<p class="work-title">  テスト作品  </p>');
  expect(reading.readWorkTitle(page)).toEqual([{ kind: 'text', text: '  テスト作品  ' }]);
});

// TR-104: absent or blank work-title selectors read empty parts.
test('TestEpisodeReadingWorkTitle_AbsentOrBlank_Read_EmptyParts', () => {
  expect(reading.readWorkTitle(pageAt(''))).toEqual([]);
  expect(reading.readWorkTitle(pageAt('<p class="work-title">   </p>'))).toEqual([]);
});

// TR-104: a short story uses its short-story work-title selectors.
test('TestEpisodeReadingWorkTitle_ShortStory_Read_ShortStoryTitleParts', () => {
  const page = pageAt(
    '<p class="work-title">連載作品</p><h1 class="short-story-title">短編作品</h1>',
  );
  expect(reading.readWorkTitle(page, true)).toEqual([{ kind: 'text', text: '短編作品' }]);
});

// TR-104: the episode title is read as raw parts, or empty parts when absent or blank.
test('TestEpisodeReadingEpisodeTitle_PresentOrBlank_Read_RawPartsOrEmpty', () => {
  expect(
    reading.readEpisodeTitle(pageAt('<h1 class="episode-title"> 第一話 </h1>'), '202'),
  ).toEqual({
    id: '202:title',
    section: 'title',
    parts: [{ kind: 'text', text: ' 第一話 ' }],
  });
  expect(reading.readEpisodeTitle(pageAt('<h1 class="episode-title">  </h1>'), '202')).toEqual({
    id: '202:title',
    section: 'title',
    parts: [],
  });
  expect(reading.readEpisodeTitle(pageAt(''), '202')).toEqual({
    id: '202:title',
    section: 'title',
    parts: [],
  });
});

// TR-104, TR-105, TR-12: ruby in a title is kept as its base and reading parts.
test('TestEpisodeReadingEpisodeTitle_Ruby_Read_RubyPart', () => {
  const page = pageAt('<h1 class="episode-title"><ruby>強敵<rt>とも</rt></ruby></h1>');
  expect(reading.readEpisodeTitle(page, '202')).toEqual({
    id: '202:title',
    section: 'title',
    parts: [{ kind: 'ruby', base: '強敵', reading: 'とも' }],
  });
});

// TR-104: the source-element map contains the title element when non-empty and every paragraph element.
test('TestEpisodeReadingSourceElements_Present_Read_MapsTitleAndParagraphs', () => {
  const page = pageAt(
    '<h1 class="episode-title"> 第一話 </h1><div class="body"><p>一</p><p>二</p></div>',
  );
  const sources = reading.page.readSourceElements(page, '202');
  expect(sources.get('202:title')?.textContent).toBe(' 第一話 ');
  expect(sources.get('202:body:0')?.textContent).toBe('一');
  expect(sources.get('202:body:1')?.textContent).toBe('二');
  expect(
    reading.page.readSourceElements(pageAt('<h1 class="episode-title">  </h1>'), '202').size,
  ).toBe(0);
});

// TR-104, TR-105: non-empty selection uses raw parts and skips script/style content.
test('TestEpisodeReadingEpisodeTitle_ScriptOnly_Read_EmptyParts', () => {
  const page = pageAt('<h1 class="episode-title"><script>消す</script></h1>');
  expect(reading.readEpisodeTitle(page, '202')).toEqual({
    id: '202:title',
    section: 'title',
    parts: [],
  });
});

// TR-104: raw-part non-empty selection falls through to the next selector after a skipped-only match.
test('TestEpisodeReadingEpisodeTitle_SkippedOnlyMatch_Read_FallsThrough', () => {
  const fallback = createEpisodeReading({
    workTitle: ['.work-title'],
    episodeTitle: ['.empty-title', '.episode-title'],
    body: '.body',
    bodyParagraph: '.body p',
  });
  const page = pageAt(
    '<h1 class="empty-title"><style>消す</style></h1><h1 class="episode-title">本当の題</h1>',
  );
  expect(fallback.readEpisodeTitle(page, '202')).toEqual({
    id: '202:title',
    section: 'title',
    parts: [{ kind: 'text', text: '本当の題' }],
  });
});

// TR-09, TR-104, TR-11: each section reads its paragraphs with its own ID constructor and matching section.
test('TestEpisodeReadingParagraphs_Sections_Read_SectionIDsAndParts', () => {
  const page = pageAt(
    '<div class="preface"><p>前</p></div>' +
      '<div class="body"><p>本</p><p>二</p></div>' +
      '<div class="afterword"><p>後</p></div>',
  );
  expect(sectionReading.readParagraphs(page, '202')).toEqual({
    preface: [{ id: '202:preface:0', section: 'preface', parts: [{ kind: 'text', text: '前' }] }],
    body: [
      { id: '202:body:0', section: 'body', parts: [{ kind: 'text', text: '本' }] },
      { id: '202:body:1', section: 'body', parts: [{ kind: 'text', text: '二' }] },
    ],
    afterword: [
      { id: '202:afterword:0', section: 'afterword', parts: [{ kind: 'text', text: '後' }] },
    ],
  });
});

// TR-104: an absent preface or afterword container reads as an empty section.
test('TestEpisodeReadingParagraphs_AbsentSections_Read_EmptyArrays', () => {
  const page = pageAt('<div class="body"><p>本</p></div>');
  expect(sectionReading.readParagraphs(page, '202')).toEqual({
    preface: [],
    body: [{ id: '202:body:0', section: 'body', parts: [{ kind: 'text', text: '本' }] }],
    afterword: [],
  });
});

// TR-104: an adapter without preface and afterword selectors reads empty sections.
test('TestEpisodeReadingParagraphs_NoSectionSelectors_Read_EmptySections', () => {
  const page = pageAt('<div class="body"><p>本</p></div>');
  expect(reading.readParagraphs(page, '202')).toEqual({
    preface: [],
    body: [{ id: '202:body:0', section: 'body', parts: [{ kind: 'text', text: '本' }] }],
    afterword: [],
  });
});

// TR-104: the source-element map covers the title and every section paragraph ID.
test('TestEpisodeReadingSourceElements_Sections_Read_MapsAllSectionIDs', () => {
  const page = pageAt(
    '<h1 class="episode-title">第一話</h1>' +
      '<div class="preface"><p>前</p></div>' +
      '<div class="body"><p>本</p></div>' +
      '<div class="afterword"><p>後</p></div>',
  );
  const sources = sectionReading.page.readSourceElements(page, '202');
  expect([...sources.keys()]).toEqual([
    '202:title',
    '202:preface:0',
    '202:body:0',
    '202:afterword:0',
  ]);
  expect(sources.get('202:preface:0')?.textContent).toBe('前');
  expect(sources.get('202:body:0')?.textContent).toBe('本');
  expect(sources.get('202:afterword:0')?.textContent).toBe('後');
});
