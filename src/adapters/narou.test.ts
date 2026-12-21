// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { expect, test } from 'vitest';
import type { EpisodeUrl } from './narou';
import { episodeBody, episodeParagraphs, narouAdapter, parseEpisodeUrl } from './narou';

const validUrl = 'https://ncode.syosetu.com/n1234ab/1/';
// happy-dom rewrites import.meta.url to an http URL, so read from the project root.
const fixture = readFileSync('src/adapters/fixtures/narou-episode-unit.html', 'utf8');
const shortFixture = readFileSync('src/adapters/fixtures/narou-short-story-unit.html', 'utf8');

const accepted: Array<[string, string, EpisodeUrl]> = [
  ['Episode', validUrl, { workId: 'n1234ab', episodeId: '1' }],
  ['NoTrailingSlash', 'https://ncode.syosetu.com/n1234ab/1', { workId: 'n1234ab', episodeId: '1' }],
  ['Query', `${validUrl}?p=2`, { workId: 'n1234ab', episodeId: '1' }],
  ['Fragment', `${validUrl}#section`, { workId: 'n1234ab', episodeId: '1' }],
  ['Novel18', 'https://novel18.syosetu.com/n9876zy/12/', { workId: 'n9876zy', episodeId: '12' }],
  ['ShortStory', 'https://ncode.syosetu.com/n1234ab/', { workId: 'n1234ab', episodeId: 'n1234ab' }],
  [
    'ShortStoryNovel18',
    'https://novel18.syosetu.com/n1234ab/',
    { workId: 'n1234ab', episodeId: 'n1234ab' },
  ],
  ['UppercaseNcode', 'https://ncode.syosetu.com/N1234AB/1/', { workId: 'n1234ab', episodeId: '1' }],
];

const rejected: Array<[string, string]> = [
  ['Http', 'http://ncode.syosetu.com/n1234ab/1/'],
  ['AnotherHost', 'https://example.com/n1234ab/1/'],
  ['Port', 'https://ncode.syosetu.com:8443/n1234ab/1/'],
  ['NotNcode', 'https://ncode.syosetu.com/rank/1/'],
  ['NoNcode', 'https://ncode.syosetu.com/'],
  ['NonNumericEpisode', 'https://ncode.syosetu.com/n1234ab/abc/'],
  ['ExtraSegment', 'https://ncode.syosetu.com/n1234ab/1/2/'],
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

// TR-10: a Narou episode URL is accepted, on both hosts and for a short story.
test.each(accepted)('TestParseEpisodeUrl_%s_Parsed_Accepted', (_case, url, ids) => {
  expect(parseEpisodeUrl(url)).toEqual(ids);
});

// TR-10: another host, port, path or ID is rejected.
test.each(rejected)('TestParseEpisodeUrl_%s_Parsed_Rejected', (_case, url) => {
  expect(parseEpisodeUrl(url)).toBeNull();
});

// TR-09: match follows the parsed URL.
test.each(matchCases)('TestNarouAdapterMatch_%s_Checked_Matched', (_case, url, matched) => {
  expect(narouAdapter.match(url)).toBe(matched);
});

// TR-09: parse reads the IDs from the document URL and stamps the site.
test('TestNarouAdapterParse_EpisodeUrl_Loaded_ReturnsIdsAndSite', () => {
  expect(narouAdapter.parse(pageAt(''))).toMatchObject({
    site: 'narou',
    workId: 'n1234ab',
    episodeId: '1',
  });
});

// TR-09: parse throws when the document URL is not an episode.
test('TestNarouAdapterParse_NonEpisodeUrl_Parsed_Throws', () => {
  expect(() => narouAdapter.parse(pageAt('', 'https://example.com/'))).toThrow(
    'not an episode URL',
  );
});

// TR-10, TR-11, TR-12: the title and the full body of the fixture, without the preface or afterword.
test('TestNarouAdapterParse_Fixture_Loaded_ReadsTitleAndParagraphs', () => {
  const episode = narouAdapter.parse(pageAt(fixture));
  expect(episode.title).toBe('第一話 テスト');
  expect(episode.paragraphs).toEqual([
    { id: '1:0', parts: [{ kind: 'text', text: '最初の段落です。' }] },
    { id: '1:1', parts: [{ kind: 'text', text: '＊＊＊' }] },
    {
      id: '1:2',
      parts: [
        { kind: 'text', text: '強敵' },
        { kind: 'ruby', base: '強敵', reading: 'とも' },
        { kind: 'text', text: 'が現れた。' },
      ],
    },
    { id: '1:3', parts: [] },
    { id: '1:4', parts: [{ kind: 'text', text: '一\n二' }] },
    { id: '1:5', parts: [{ kind: 'text', text: '最後の段落です。' }] },
  ]);
});

// TR-10: a short story is the work page with a body, and its episode ID is the work ID.
test('TestNarouAdapterParse_ShortStoryFixture_Loaded_ReturnsWorkAsEpisode', () => {
  const episode = narouAdapter.parse(pageAt(shortFixture, 'https://ncode.syosetu.com/n1234ab/'));
  expect(episode.episodeId).toBe(episode.workId);
  expect(episode.title).toBe('短編の題');
  expect(episode.paragraphs).toHaveLength(2);
});

// TR-10: a text part is trimmed.
test('TestNarouAdapterParse_PaddedText_Loaded_Trimmed', () => {
  const html = '<div class="p-novel__body"><div class="p-novel__text"><p> 文章 </p></div></div>';
  expect(narouAdapter.parse(pageAt(html)).paragraphs[0]?.parts).toEqual([
    { kind: 'text', text: '文章' },
  ]);
});

// TR-10: the episode body element is found by the adapter's selector.
test('TestEpisodeBody_Fixture_Read_ReturnsBody', () => {
  const body = episodeBody(pageAt(fixture));
  expect(body?.querySelectorAll('p').length).toBeGreaterThan(0);
});

// TR-10: a work page without the novel body reads null.
test('TestEpisodeBody_WorkPage_Read_Null', () => {
  const html = '<h1 class="p-novel__title">作品</h1>';
  expect(episodeBody(pageAt(html, 'https://ncode.syosetu.com/n1234ab/'))).toBeNull();
});

// TR-10: the body paragraph elements are read in document order.
test('TestEpisodeParagraphs_Fixture_Read_ReturnsParagraphs', () => {
  const paragraphs = episodeParagraphs(pageAt(fixture));
  expect(paragraphs).toHaveLength(6);
  expect(paragraphs[0]?.tagName).toBe('P');
});

// TR-10: a page without the body reads no paragraphs.
test('TestEpisodeParagraphs_EmptyDocument_Read_Empty', () => {
  expect(episodeParagraphs(pageAt(''))).toEqual([]);
});
