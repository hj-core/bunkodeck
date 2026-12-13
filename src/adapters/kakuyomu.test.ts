// @vitest-environment happy-dom
import { Window } from 'happy-dom';
import { expect, test } from 'vitest';
import { kakuyomuAdapter, parseEpisodeUrl } from './kakuyomu';

const validUrl = 'https://kakuyomu.jp/works/101/episodes/202';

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
 * Builds a document whose location is `url`. happy-dom implements the DOM
 * interface at runtime, but its TypeScript types are structurally narrower.
 */
function pageAt(url: string): Document {
  return new Window({ url }).document as unknown as Document;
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
  expect(kakuyomuAdapter.parse(pageAt(validUrl))).toMatchObject({
    workId: '101',
    episodeId: '202',
  });
});

// TR-09: parse throws when the document URL is not an episode.
test('TestKakuyomuAdapterParse_NonEpisodeUrl_Parsed_Throws', () => {
  expect(() => kakuyomuAdapter.parse(pageAt('https://kakuyomu.jp/works/101'))).toThrow(
    'not an episode URL',
  );
});
