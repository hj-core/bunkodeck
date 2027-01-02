// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { SourcePart } from '@/domain/site';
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

// TR-09, TR-10, TR-104, TR-105, TR-11, FR-TRANS-02, FR-TRANS-12, FR-TRANS-13: the titles and the raw paragraphs of the fixture, in order.
test('TestKakuyomuAdapterParse_Fixture_Loaded_ReadsTitleAndParagraphs', () => {
  const episode = kakuyomuAdapter.parse(pageAt(fixture));
  expect(episode.workTitle).toEqual([{ kind: 'text', text: 'テスト作品' }]);
  expect(episode.episodeTitle).toEqual({
    id: '202:title',
    section: 'title',
    parts: [{ kind: 'text', text: '第一話 テスト' }],
  });
  expect(episode.preface).toEqual([]);
  expect(episode.body).toEqual([
    { id: '202:body:0', section: 'body', parts: [{ kind: 'text', text: '最初の段落です。' }] },
    { id: '202:body:1', section: 'body', parts: [{ kind: 'text', text: '＊＊＊' }] },
    { id: '202:body:2', section: 'body', parts: [{ kind: 'text', text: '二番目の段落です。' }] },
    { id: '202:body:3', section: 'body', parts: [{ kind: 'text', text: '   ' }] },
    { id: '202:body:4', section: 'body', parts: [{ kind: 'text', text: '三番目の段落です。' }] },
  ]);
  expect(episode.afterword).toEqual([]);
});

// TR-106: a divider is an ordinary paragraph.
test('TestKakuyomuAdapterParse_Divider_Loaded_KeptAsParagraph', () => {
  expect(kakuyomuAdapter.parse(pageAt(fixture)).body[1]?.parts).toEqual([
    { kind: 'text', text: '＊＊＊' },
  ]);
});

// TR-105: a raw text part keeps its padding.
test('TestKakuyomuAdapterParse_PaddedText_Loaded_Untrimmed', () => {
  const html = '<div class="widget-episodeBody"><p> 文章 </p></div>';
  expect(kakuyomuAdapter.parse(pageAt(html)).body[0]?.parts).toEqual([
    { kind: 'text', text: ' 文章 ' },
  ]);
});

// TR-11, TR-105: a whitespace-only paragraph keeps its ID and raw text part.
test('TestKakuyomuAdapterParse_WhitespaceParagraph_Loaded_KeptUntrimmed', () => {
  const paragraph = kakuyomuAdapter
    .parse(pageAt(fixture))
    .body.find((candidate) => candidate.id === '202:body:3');
  expect(paragraph?.parts).toEqual([{ kind: 'text', text: '   ' }]);
});

// TR-10, TR-104: the episode title falls back to the header when the class is absent.
test('TestKakuyomuAdapterParse_NoTitleClass_Loaded_FallsBackToHeader', () => {
  const html = '<h1>別の見出し</h1><header class="widget-episodeHeader"><h1>本物の題</h1></header>';
  expect(kakuyomuAdapter.parse(pageAt(html)).episodeTitle).toEqual({
    id: '202:title',
    section: 'title',
    parts: [{ kind: 'text', text: '本物の題' }],
  });
});

// TR-10, TR-105, TR-12: ruby in the work and episode titles is read as raw ruby parts.
test('TestKakuyomuAdapterParse_RubyTitles_Loaded_ReadsRubyParts', () => {
  const html =
    '<p id="contentMain-header-workTitle"><ruby>作品<rt>さくひん</rt></ruby></p>' +
    '<h1 class="widget-episodeTitle"><ruby>強敵<rt>とも</rt></ruby></h1>';
  const episode = kakuyomuAdapter.parse(pageAt(html));
  expect(episode.workTitle).toEqual([{ kind: 'ruby', base: '作品', reading: 'さくひん' }]);
  expect(episode.episodeTitle).toEqual({
    id: '202:title',
    section: 'title',
    parts: [{ kind: 'ruby', base: '強敵', reading: 'とも' }],
  });
});

/** Wraps paragraph HTML in the episode body. */
function body(html: string): string {
  return `<div class="widget-episodeBody"><p>${html}</p></div>`;
}

const partCases: Array<[string, string, SourcePart[]]> = [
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

// FR-TRANS-03, FR-TRANS-15, TR-12: each case reads the expected raw parts.
test.each(partCases)('TestKakuyomuAdapterParse_%s_Loaded_ReadsParts', (_case, html, parts) => {
  expect(kakuyomuAdapter.parse(pageAt(html)).body[0]?.parts).toEqual(parts);
});

// TR-10, TR-104: the work title is read from the work-title element, not the episode title.
test('TestKakuyomuWorkTitle_Fixture_Read_WorkTitle', () => {
  expect(kakuyomuAdapter.parse(pageAt(fixture)).workTitle).toEqual([
    { kind: 'text', text: 'テスト作品' },
  ]);
});

// TR-104: an absent or blank work title reads empty and never uses the episode title.
test('TestKakuyomuWorkTitle_AbsentOrBlank_Read_Empty', () => {
  expect(
    kakuyomuAdapter.parse(pageAt('<p class="widget-episodeTitle">第一話</p>')).workTitle,
  ).toEqual([]);
  expect(
    kakuyomuAdapter.parse(pageAt('<p id="contentMain-header-workTitle">  </p>')).workTitle,
  ).toEqual([]);
});

// TR-10, TR-104: the page reader maps the non-empty title element to the reserved title ID.
test('TestKakuyomuPageSourceElements_Title_Read_MapsTitleElement', () => {
  const sources = kakuyomuPage.readSourceElements(
    pageAt('<h1 class="widget-episodeTitle">第一話</h1>'),
    '202',
  );
  expect(sources.get('202:title')?.textContent).toBe('第一話');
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

// TR-10: body paragraph elements are mapped in document order.
test('TestKakuyomuPageSourceElements_Paragraphs_Read_MapsElements', () => {
  const sources = kakuyomuPage.readSourceElements(pageAt(fixture), '202');
  expect(sources.get('202:body:0')?.tagName).toBe('P');
  expect(sources.has('202:preface:0')).toBe(false);
  expect(sources.has('202:afterword:0')).toBe(false);
});

// TR-10, TR-104: a page without a title or body maps no source elements.
test('TestKakuyomuPageSourceElements_EmptyDocument_Read_EmptyMap', () => {
  expect(kakuyomuPage.readSourceElements(pageAt(''), '202').size).toBe(0);
});

// TR-10, TR-104: elements outside the episode body are not extracted as paragraphs.
test('TestKakuyomuAdapterParse_ElementsOutsideBody_Loaded_OnlyBodySection', () => {
  const html =
    '<h1 class="widget-episodeTitle">第一話</h1>' +
    '<div class="widget-episodeBody"><p>本</p></div>' +
    '<p>本文外</p>';
  const episode = kakuyomuAdapter.parse(pageAt(html));
  expect(episode.preface).toEqual([]);
  expect(episode.body).toEqual([
    { id: '202:body:0', section: 'body', parts: [{ kind: 'text', text: '本' }] },
  ]);
  expect(episode.afterword).toEqual([]);
});
