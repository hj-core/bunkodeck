// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { expect, test } from 'vitest';
import { kakuyomuAdapter, parseEpisodeUrl } from './kakuyomu';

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
  ['Http', 'http://kakuyomu.jp/works/101/episodes/202'],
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

/**
 * Builds a document with `html` at `url`. happy-dom implements the DOM
 * interface at runtime, but its TypeScript types are structurally narrower.
 */
function pageAt(html: string, url = validUrl): Document {
  const window = new Window({ url });
  window.document.write(html);
  window.document.close();
  return window.document as unknown as Document;
}

// TR-10: an episode URL is accepted with a trailing slash, a query or a fragment.
test.each(accepted)('TestParseEpisodeUrl_%s_Parsed_Accepted', (_case, url) => {
  expect(parseEpisodeUrl(url)).toEqual({ workId: '101', episodeId: '202' });
});

// TR-10: another host, port, path or ID is rejected.
test.each(rejected)('TestParseEpisodeUrl_%s_Parsed_Rejected', (_case, url) => {
  expect(parseEpisodeUrl(url)).toBeNull();
});

// TR-09: match follows the parsed URL.
test.each(matchCases)('TestKakuyomuAdapterMatch_%s_Checked_Matched', (_case, url, matched) => {
  expect(kakuyomuAdapter.match(url)).toBe(matched);
});

// TR-09: parse reads the IDs from the document URL.
test('TestKakuyomuAdapterParse_EpisodeUrl_Loaded_ReturnsIds', () => {
  expect(kakuyomuAdapter.parse(pageAt(''))).toMatchObject({ workId: '101', episodeId: '202' });
});

// TR-09: parse throws when the document URL is not an episode.
test('TestKakuyomuAdapterParse_NonEpisodeUrl_Parsed_Throws', () => {
  expect(() => kakuyomuAdapter.parse(pageAt('', 'https://kakuyomu.jp/works/101'))).toThrow(
    'not an episode URL',
  );
});

// TR-10, TR-11: the title and the indexed paragraphs of the fixture.
test('TestKakuyomuAdapterParse_Fixture_Loaded_ReadsTitleAndParagraphs', () => {
  const episode = kakuyomuAdapter.parse(pageAt(fixture));
  expect(episode.title).toBe('第一話 テスト');
  expect(episode.paragraphs.map((paragraph) => paragraph.id)).toEqual([
    '202:0',
    '202:1',
    '202:2',
    '202:3',
    '202:4',
  ]);
  expect(episode.paragraphs[0]?.parts).toEqual([{ kind: 'text', text: '最初の段落です。' }]);
});

// TR-11: a divider is an ordinary paragraph.
test('TestKakuyomuAdapterParse_Divider_Loaded_KeptAsParagraph', () => {
  expect(kakuyomuAdapter.parse(pageAt(fixture)).paragraphs[1]?.parts).toEqual([
    { kind: 'text', text: '＊＊＊' },
  ]);
});

// D-10: a text part is trimmed.
test('TestKakuyomuAdapterParse_PaddedText_Loaded_Trimmed', () => {
  const html = '<div class="widget-episodeBody"><p> 文章 </p></div>';
  expect(kakuyomuAdapter.parse(pageAt(html)).paragraphs[0]?.parts).toEqual([
    { kind: 'text', text: '文章' },
  ]);
});

// TR-11: an empty paragraph keeps its ID and has no parts.
test('TestKakuyomuAdapterParse_EmptyParagraph_Loaded_KeptWithNoParts', () => {
  const paragraph = kakuyomuAdapter
    .parse(pageAt(fixture))
    .paragraphs.find((candidate) => candidate.id === '202:3');
  expect(paragraph?.parts).toEqual([]);
});

// TR-10: the title falls back to the header when the class is absent.
test('TestKakuyomuAdapterParse_NoTitleClass_Loaded_FallsBackToHeader', () => {
  const html = '<h1>別の見出し</h1><header class="widget-episodeHeader"><h1>本物の題</h1></header>';
  expect(kakuyomuAdapter.parse(pageAt(html)).title).toBe('本物の題');
});
