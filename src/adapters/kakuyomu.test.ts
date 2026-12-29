// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { ParagraphPart } from '@/domain/site';
import { createPageBuilder } from './fixtures/page.fixture';
import { kakuyomuAdapter, kakuyomuPage, kakuyomuPageKind, parseEpisodeUrl } from './kakuyomu';

const validUrl = 'https://kakuyomu.jp/works/101/episodes/202';
// happy-dom rewrites import.meta.url to an http URL, so read from the project root.
const fixture = readFileSync('src/adapters/fixtures/kakuyomu-episode-unit.html', 'utf8');

const accepted: Array<[string, string]> = [
  ['Plain', validUrl],
  ['TrailingSlash', `${validUrl}/`],
  ['Query', `${validUrl}?foo=bar`],
  ['Fragment', `${validUrl}#section`],
  ['QueryAndFragment', `${validUrl}?foo=bar#section`],
];

const rejected: Array<[string, string]> = [
  ['HTTP', 'http://kakuyomu.jp/works/101/episodes/202'],
  ['AnotherHost', 'https://example.com/works/101/episodes/202'],
  ['Port', 'https://kakuyomu.jp:8443/works/101/episodes/202'],
  ['WorkPage', 'https://kakuyomu.jp/works/101'],
  ['NonNumeric', 'https://kakuyomu.jp/works/abc/episodes/202'],
  ['ExtraSegment', `${validUrl}/102`],
  ['TrailingDot', `${validUrl}.`],
  ['Malformed', 'not a url'],
];

const matchCases: Array<[string, string, boolean]> = [
  ...accepted.map(([name, url]): [string, string, boolean] => [name, url, true]),
  ...rejected.map(([name, url]): [string, string, boolean] => [name, url, false]),
];

const pageAt = createPageBuilder(validUrl);

// TR-10: an episode URL is accepted with a trailing slash, a query or a fragment.
test.each(accepted)('TestParseEpisodeURL_%s_Parsed_Accepted', (_case, url) => {
  expect(parseEpisodeUrl(url)).toEqual({ site: 'kakuyomu', workId: '101', episodeId: '202' });
});

// TR-10: another host, port, path or ID is rejected.
test.each(rejected)('TestParseEpisodeURL_%s_Parsed_Rejected', (_case, url) => {
  expect(parseEpisodeUrl(url)).toBeNull();
});

// TR-09: match follows the parsed URL.
test.each(matchCases)('TestKakuyomuAdapterMatch_%s_Checked_Matched', (_case, url, matched) => {
  expect(kakuyomuAdapter.match(url)).toBe(matched);
});

// TR-10: a matched Kakuyomu page is always an episode, since its URL shape is one.
test('TestKakuyomuPageKind_AnyPage_Read_Episode', () => {
  expect(kakuyomuPageKind()).toBe('episode');
});

// TR-09: parse reads the IDs from the document URL.
test('TestKakuyomuAdapterParse_EpisodeURL_Loaded_ReturnsIDs', () => {
  expect(kakuyomuAdapter.parse(pageAt(''))).toMatchObject({
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
});

// TR-09: parse throws when the document URL is not an episode.
test('TestKakuyomuAdapterParse_NonEpisodeURL_Parsed_Throws', () => {
  expect(() => kakuyomuAdapter.parse(pageAt('', 'https://kakuyomu.jp/works/101'))).toThrow();
});

// TR-10, TR-11, FR-TRANS-02: the titles and the raw paragraphs of the fixture, in order.
test('TestKakuyomuAdapterParse_Fixture_Loaded_ReadsTitleAndParagraphs', () => {
  const episode = kakuyomuAdapter.parse(pageAt(fixture));
  expect(episode.workTitle).toBe('テスト作品');
  expect(episode.episodeTitle).toBe('第一話 テスト');
  expect(episode.paragraphs).toEqual([
    { id: '202:0', parts: [{ kind: 'text', text: '最初の段落です。' }] },
    { id: '202:1', parts: [{ kind: 'text', text: '＊＊＊' }] },
    { id: '202:2', parts: [{ kind: 'text', text: '二番目の段落です。' }] },
    { id: '202:3', parts: [{ kind: 'text', text: '   ' }] },
    { id: '202:4', parts: [{ kind: 'text', text: '三番目の段落です。' }] },
  ]);
});

// TR-11: a divider is an ordinary paragraph.
test('TestKakuyomuAdapterParse_Divider_Loaded_KeptAsParagraph', () => {
  expect(kakuyomuAdapter.parse(pageAt(fixture)).paragraphs[1]?.parts).toEqual([
    { kind: 'text', text: '＊＊＊' },
  ]);
});

// TR-10: a raw text part keeps its padding.
test('TestKakuyomuAdapterParse_PaddedText_Loaded_Untrimmed', () => {
  const html = '<div class="widget-episodeBody"><p> 文章 </p></div>';
  expect(kakuyomuAdapter.parse(pageAt(html)).paragraphs[0]?.parts).toEqual([
    { kind: 'text', text: ' 文章 ' },
  ]);
});

// TR-11: a whitespace-only paragraph keeps its ID and raw text part.
test('TestKakuyomuAdapterParse_WhitespaceParagraph_Loaded_KeptUntrimmed', () => {
  const paragraph = kakuyomuAdapter
    .parse(pageAt(fixture))
    .paragraphs.find((candidate) => candidate.id === '202:3');
  expect(paragraph?.parts).toEqual([{ kind: 'text', text: '   ' }]);
});

// TR-10: the episode title falls back to the header when the class is absent.
test('TestKakuyomuAdapterParse_NoTitleClass_Loaded_FallsBackToHeader', () => {
  const html = '<h1>別の見出し</h1><header class="widget-episodeHeader"><h1>本物の題</h1></header>';
  expect(kakuyomuAdapter.parse(pageAt(html)).episodeTitle).toBe('本物の題');
});

/** Wraps paragraph HTML in the episode body. */
function body(html: string): string {
  return `<div class="widget-episodeBody"><p>${html}</p></div>`;
}

const partCases: Array<[string, string, ParagraphPart[]]> = [
  [
    'Ruby',
    body('強敵<ruby>強敵<rt>とも</rt></ruby>'),
    [
      { kind: 'text', text: '強敵' },
      { kind: 'ruby', base: '強敵', reading: 'とも' },
    ],
  ],
  [
    'ConsecutiveRuby',
    body('<ruby>強<rt>つよ</rt></ruby><ruby>敵<rt>とも</rt></ruby>'),
    [
      { kind: 'ruby', base: '強', reading: 'つよ' },
      { kind: 'ruby', base: '敵', reading: 'とも' },
    ],
  ],
  [
    'MultipleRt',
    body('<ruby>漢字<rt>かん</rt><rt>じ</rt></ruby>'),
    [{ kind: 'ruby', base: '漢字', reading: 'かんじ' }],
  ],
  [
    'Rp',
    body('<ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>'),
    [{ kind: 'ruby', base: '漢字', reading: 'かんじ' }],
  ],
  ['RubyWithoutRt', body('<ruby>漢字</ruby>'), [{ kind: 'ruby', base: '漢字', reading: '' }]],
  [
    'TextAroundRubyWithoutRt',
    body('前<ruby>漢字</ruby>後'),
    [
      { kind: 'text', text: '前' },
      { kind: 'ruby', base: '漢字', reading: '' },
      { kind: 'text', text: '後' },
    ],
  ],
  [
    'NestedInline',
    body('前<em>中</em>後'),
    [
      { kind: 'text', text: '前' },
      { kind: 'text', text: '中' },
      { kind: 'text', text: '後' },
    ],
  ],
  [
    'WhitespaceBetweenInline',
    body('<span>前</span>\n<span>後</span>'),
    [
      { kind: 'text', text: '前' },
      { kind: 'text', text: '\n' },
      { kind: 'text', text: '後' },
    ],
  ],
  [
    'Br',
    body('一<br>二'),
    [
      { kind: 'text', text: '一' },
      { kind: 'text', text: '\n' },
      { kind: 'text', text: '二' },
    ],
  ],
  ['FormattingWhitespace', body('\n  文章\n'), [{ kind: 'text', text: '\n  文章\n' }]],
  [
    'ScriptAndStyle',
    body('前<script>消す</script><style>消す</style>後'),
    [
      { kind: 'text', text: '前' },
      { kind: 'text', text: '後' },
    ],
  ],
];

// FR-TRANS-03, TR-12: each case reads the expected raw parts.
test.each(partCases)('TestKakuyomuAdapterParse_%s_Loaded_ReadsParts', (_case, html, parts) => {
  expect(kakuyomuAdapter.parse(pageAt(html)).paragraphs[0]?.parts).toEqual(parts);
});

// TR-10: the work title is read from the work-title element, not the episode title.
test('TestKakuyomuWorkTitle_Fixture_Read_WorkTitle', () => {
  expect(kakuyomuAdapter.parse(pageAt(fixture)).workTitle).toBe('テスト作品');
});

// TR-10: an absent or blank work title reads empty and never uses the episode title.
test('TestKakuyomuWorkTitle_AbsentOrBlank_Read_Empty', () => {
  expect(kakuyomuAdapter.parse(pageAt('<p class="widget-episodeTitle">第一話</p>')).workTitle).toBe(
    '',
  );
  expect(
    kakuyomuAdapter.parse(pageAt('<p id="contentMain-header-workTitle">  </p>')).workTitle,
  ).toBe('');
});

// TR-10: the episode body element is found by the adapter's selector.
test('TestEpisodeBody_Fixture_Read_ReturnsBody', () => {
  const body = kakuyomuPage.readBodyElement(pageAt(fixture));
  expect(body?.querySelectorAll('p').length).toBeGreaterThan(0);
});

// TR-10: a page without the body reads null.
test('TestEpisodeBody_EmptyDocument_Read_Null', () => {
  expect(kakuyomuPage.readBodyElement(pageAt(''))).toBeNull();
});

// TR-10: the body paragraph elements are read in document order.
test('TestEpisodeParagraphs_Fixture_Read_ReturnsParagraphs', () => {
  const paragraphs = kakuyomuPage.readParagraphElements(pageAt(fixture));
  expect(paragraphs.length).toBeGreaterThan(0);
  expect(paragraphs[0]?.tagName).toBe('P');
});

// TR-10: a page without the body reads no paragraphs.
test('TestEpisodeParagraphs_EmptyDocument_Read_Empty', () => {
  expect(kakuyomuPage.readParagraphElements(pageAt(''))).toEqual([]);
});
