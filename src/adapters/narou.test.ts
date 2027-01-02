// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { EpisodeUrl } from '@/domain/site';
import { createPageBuilder } from './fixtures/page.fixture';
import { narouAdapter, narouPage, narouPageKind, parseEpisodeUrl } from './narou';

const validUrl = 'https://ncode.syosetu.com/n1234ab/1/';
// happy-dom rewrites import.meta.url to an http URL, so read from the project root.
const fixture = readFileSync('src/adapters/fixtures/narou-episode-unit.html', 'utf8');
const shortFixture = readFileSync('src/adapters/fixtures/narou-short-story-unit.html', 'utf8');

const accepted: Array<[string, string, Omit<EpisodeUrl, 'site'>]> = [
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
  ['HTTP', 'http://ncode.syosetu.com/n1234ab/1/'],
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

const pageAt = createPageBuilder(validUrl);

// TR-103: a Narou episode URL is accepted, on both hosts and for a short story.
test.each(accepted)('TestParseEpisodeURL_%s_Parsed_Accepted', (_case, url, ids) => {
  expect(parseEpisodeUrl(url)).toEqual({ site: 'narou', ...ids });
});

// TR-103: another host, port, path or ID is rejected.
test.each(rejected)('TestParseEpisodeURL_%s_Parsed_Rejected', (_case, url) => {
  expect(parseEpisodeUrl(url)).toBeNull();
});

// TR-09: match follows the parsed URL.
test.each(matchCases)('TestNarouAdapterMatch_%s_Checked_Matched', (_case, url, matched) => {
  expect(narouAdapter.match(url)).toBe(matched);
});

// TR-103: a work URL without an episode body is a table of contents, not a short story.
test('TestNarouPageKind_WorkURLWithoutBody_Read_Work', () => {
  const page = createPageBuilder('https://ncode.syosetu.com/n1234ab/')(
    '<h1 class="p-novel__title">作品名</h1>',
  );
  expect(narouPageKind(page)).toBe('work');
});

// TR-103: a work URL with an episode body is a short story.
test('TestNarouPageKind_WorkURLWithBody_Read_Episode', () => {
  const page = createPageBuilder('https://ncode.syosetu.com/n1234ab/')(shortFixture);
  expect(narouPageKind(page)).toBe('episode');
});

// TR-103: an episode URL without a body is still an episode page.
test('TestNarouPageKind_EpisodeURLWithoutBody_Read_Episode', () => {
  const page = createPageBuilder(validUrl)('<p>no body</p>');
  expect(narouPageKind(page)).toBe('episode');
});

// TR-09: parse reads the IDs from the document URL and stamps the site.
test('TestNarouAdapterParse_EpisodeURL_Loaded_ReturnsIDsAndSite', () => {
  expect(narouAdapter.parse(pageAt(''))).toMatchObject({
    site: 'narou',
    workId: 'n1234ab',
    episodeId: '1',
  });
});

// TR-09: parse throws when the document URL is not an episode.
test('TestNarouAdapterParse_NonEpisodeURL_Parsed_Throws', () => {
  expect(() => narouAdapter.parse(pageAt('', 'https://example.com/'))).toThrow();
});

// FR-TRANS-02, FR-TRANS-12, FR-TRANS-13, FR-TRANS-03, FR-TRANS-15, TR-09, TR-103, TR-104, TR-105, TR-11, TR-12: the titles and the raw sections of the fixture.
test('TestNarouAdapterParse_Fixture_Loaded_ReadsTitleAndSections', () => {
  const episode = narouAdapter.parse(pageAt(fixture));
  expect(episode.workTitle).toEqual([{ kind: 'text', text: 'テスト作品' }]);
  expect(episode.episodeTitle).toEqual({
    id: '1:title',
    section: 'title',
    parts: [{ kind: 'text', text: '第一話 テスト' }],
  });
  expect(episode.preface).toEqual([
    { id: '1:preface:0', section: 'preface', parts: [{ kind: 'text', text: '前書きです。' }] },
  ]);
  expect(episode.body).toEqual([
    { id: '1:body:0', section: 'body', parts: [{ kind: 'text', text: '最初の段落です。' }] },
    { id: '1:body:1', section: 'body', parts: [{ kind: 'text', text: '＊＊＊' }] },
    {
      id: '1:body:2',
      section: 'body',
      parts: [
        { kind: 'text', text: '強敵' },
        { kind: 'ruby', base: '強敵', reading: 'とも' },
        { kind: 'text', text: 'が現れた。' },
      ],
    },
    { id: '1:body:3', section: 'body', parts: [] },
    {
      id: '1:body:4',
      section: 'body',
      parts: [
        { kind: 'text', text: '一' },
        { kind: 'text', text: '\n' },
        { kind: 'text', text: '二' },
      ],
    },
    { id: '1:body:5', section: 'body', parts: [{ kind: 'text', text: '最後の段落です。' }] },
  ]);
  expect(episode.afterword).toEqual([
    { id: '1:afterword:0', section: 'afterword', parts: [{ kind: 'text', text: '後書きです。' }] },
  ]);
});

// TR-103: a short story is the work page with a body, and its episode ID is the work ID.
test('TestNarouAdapterParse_ShortStoryFixture_Loaded_ReturnsWorkAsEpisode', () => {
  const episode = narouAdapter.parse(pageAt(shortFixture, 'https://ncode.syosetu.com/n1234ab/'));
  expect(episode.episodeId).toBe(episode.workId);
  expect(episode.workTitle).toEqual([{ kind: 'text', text: '短編の題' }]);
  expect(episode.episodeTitle).toEqual({
    id: 'n1234ab:title',
    section: 'title',
    parts: [{ kind: 'text', text: '短編の題' }],
  });
  expect(episode.preface).toEqual([]);
  expect(episode.body).toEqual([
    {
      id: 'n1234ab:body:0',
      section: 'body',
      parts: [{ kind: 'text', text: '短編の最初の段落です。' }],
    },
    {
      id: 'n1234ab:body:1',
      section: 'body',
      parts: [{ kind: 'text', text: '短編の二番目の段落です。' }],
    },
  ]);
  expect(episode.afterword).toEqual([]);
});

// TR-103, TR-104, TR-12: ruby in the shared short-story title is read for both titles.
test('TestNarouAdapterParse_ShortStoryRubyTitle_Loaded_ReadsRubyParts', () => {
  const html =
    '<h1 class="p-novel__title"><ruby>短編<rt>たんぺん</rt></ruby></h1>' +
    '<div class="p-novel__body"><div class="p-novel__text"><p>本文</p></div></div>';
  const episode = narouAdapter.parse(pageAt(html, 'https://ncode.syosetu.com/n1234ab/'));
  expect(episode.workTitle).toEqual([{ kind: 'ruby', base: '短編', reading: 'たんぺん' }]);
  expect(episode.episodeTitle).toEqual({
    id: 'n1234ab:title',
    section: 'title',
    parts: [{ kind: 'ruby', base: '短編', reading: 'たんぺん' }],
  });
});

// TR-103: the page reader maps the non-empty title element to the reserved title ID.
test('TestNarouPageSourceElements_Title_Read_MapsTitleElement', () => {
  const sources = narouPage.readSourceElements(
    pageAt('<h1 class="p-novel__title">第一話</h1>'),
    '1',
  );
  expect(sources.get('1:title')?.textContent).toBe('第一話');
});

// TR-103: a raw text part keeps its padding.
test('TestNarouAdapterParse_PaddedText_Loaded_Untrimmed', () => {
  const html = '<div class="p-novel__body"><div class="p-novel__text"><p> 文章 </p></div></div>';
  expect(narouAdapter.parse(pageAt(html)).body[0]?.parts).toEqual([
    { kind: 'text', text: ' 文章 ' },
  ]);
});

// TR-103: a serialized episode reads the work-title link, not its episode title.
test('TestNarouWorkTitle_SerializedFixture_Read_WorkTitle', () => {
  expect(narouAdapter.parse(pageAt(fixture)).workTitle).toEqual([
    { kind: 'text', text: 'テスト作品' },
  ]);
});

// TR-103: a serialized page's episode title is never a work-title fallback.
test('TestNarouWorkTitle_SerializedEpisodeTitleOnly_Read_Empty', () => {
  const page = pageAt('<h1 class="p-novel__title">第一話 テスト</h1>');
  expect(narouAdapter.parse(page).workTitle).toEqual([]);
});

// TR-103: a short story reads its work title from the novel title.
test('TestNarouWorkTitle_ShortStoryFixture_Read_WorkTitle', () => {
  const page = pageAt(shortFixture, 'https://ncode.syosetu.com/n1234ab/');
  expect(narouAdapter.parse(page).workTitle).toEqual([{ kind: 'text', text: '短編の題' }]);
});

// TR-103: the novel18 host uses the same work-title selector.
test('TestNarouWorkTitle_Novel18_Read_WorkTitle', () => {
  const page = pageAt(fixture, 'https://novel18.syosetu.com/n1234ab/1/');
  expect(narouAdapter.parse(page).workTitle).toEqual([{ kind: 'text', text: 'テスト作品' }]);
});

// TR-103: the announcement note is skipped and blank work titles read empty.
test('TestNarouWorkTitle_NoteOrBlank_Read_Empty', () => {
  const note = '<div class="c-announce c-announce--note"><a href="/n1234ab/">テスト作品</a></div>';
  expect(narouAdapter.parse(pageAt(note)).workTitle).toEqual([]);
  expect(
    narouAdapter.parse(pageAt('<div class="c-announce"><a href="/n1234ab/">   </a></div>'))
      .workTitle,
  ).toEqual([]);
});

// TR-103: a serialized ruby episode title is read as raw ruby parts.
test('TestNarouAdapterParse_RubyEpisodeTitle_Loaded_ReadsRubyParts', () => {
  const html = '<h1 class="p-novel__title"><ruby>強敵<rt>とも</rt></ruby></h1>';
  const episode = narouAdapter.parse(pageAt(html));
  expect(episode.episodeTitle).toEqual({
    id: '1:title',
    section: 'title',
    parts: [{ kind: 'ruby', base: '強敵', reading: 'とも' }],
  });
});

// TR-103: the episode body element is found by the adapter's selector.
test('TestEpisodeBody_Fixture_Read_ReturnsBody', () => {
  const body = narouPage.readBodyElement(pageAt(fixture));
  expect(body?.querySelectorAll('p').length).toBeGreaterThan(0);
});

// TR-103: a work page without the novel body reads null.
test('TestEpisodeBody_WorkPage_Read_Null', () => {
  const html = '<h1 class="p-novel__title">作品</h1>';
  expect(narouPage.readBodyElement(pageAt(html, 'https://ncode.syosetu.com/n1234ab/'))).toBeNull();
});

// TR-103: all section paragraph elements are mapped with their sectioned IDs.
test('TestNarouPageSourceElements_Paragraphs_Read_MapsElements', () => {
  const sources = narouPage.readSourceElements(pageAt(fixture), '1');
  expect(sources.get('1:preface:0')?.textContent).toBe('前書きです。');
  expect(sources.get('1:body:0')?.textContent).toBe('最初の段落です。');
  expect(sources.get('1:afterword:0')?.textContent).toBe('後書きです。');
  expect([...sources.keys()]).toHaveLength(9);
});

// TR-103: site headings and metadata are not extracted as sections.
test('TestNarouAdapterParse_HeadingsAndMetadata_Loaded_NotInSections', () => {
  const html =
    '<div class="c-announce"><a href="/n1234ab/">作品</a></div>' +
    '<h1 class="p-novel__title">第一話</h1>' +
    '<div class="p-novel__body"><div class="p-novel__text"><p>本文</p></div></div>' +
    '<p>本文外</p>';
  const episode = narouAdapter.parse(pageAt(html));
  expect(episode.preface).toEqual([]);
  expect(episode.body.map((paragraph) => paragraph.parts)).toEqual([
    [{ kind: 'text', text: '本文' }],
  ]);
  expect(episode.afterword).toEqual([]);
});

// TR-103, TR-104, TR-11: Narou reads multiple preface and afterword paragraphs with per-section indices.
test('TestNarouAdapterParse_MultipleSectionParagraphs_Loaded_IndexedPerSection', () => {
  const html =
    '<div class="p-novel__body">' +
    '<div class="p-novel__text p-novel__text--preface"><p>前第一</p><p>前第二</p></div>' +
    '<div class="p-novel__text"><p>本第一</p><p>本第二</p></div>' +
    '<div class="p-novel__text p-novel__text--afterword"><p>後第一</p><p>後第二</p></div>' +
    '</div>';
  const episode = narouAdapter.parse(pageAt(html));
  expect(episode.preface.map((paragraph) => [paragraph.id, paragraph.section])).toEqual([
    ['1:preface:0', 'preface'],
    ['1:preface:1', 'preface'],
  ]);
  expect(episode.body.map((paragraph) => [paragraph.id, paragraph.section])).toEqual([
    ['1:body:0', 'body'],
    ['1:body:1', 'body'],
  ]);
  expect(episode.afterword.map((paragraph) => [paragraph.id, paragraph.section])).toEqual([
    ['1:afterword:0', 'afterword'],
    ['1:afterword:1', 'afterword'],
  ]);
});

// TR-103: a short story uses the same section selectors when the classes appear.
test('TestNarouAdapterParse_ShortStorySectionClasses_Loaded_ReadsSections', () => {
  const html =
    '<div class="p-novel__body">' +
    '<div class="p-novel__text p-novel__text--preface"><p>前</p></div>' +
    '<div class="p-novel__text"><p>本</p></div>' +
    '<div class="p-novel__text p-novel__text--afterword"><p>後</p></div>' +
    '</div>';
  const episode = narouAdapter.parse(pageAt(html, 'https://ncode.syosetu.com/n1234ab/'));
  expect(episode.preface).toEqual([
    {
      id: 'n1234ab:preface:0',
      section: 'preface',
      parts: [{ kind: 'text', text: '前' }],
    },
  ]);
  expect(episode.body).toEqual([
    { id: 'n1234ab:body:0', section: 'body', parts: [{ kind: 'text', text: '本' }] },
  ]);
  expect(episode.afterword).toEqual([
    {
      id: 'n1234ab:afterword:0',
      section: 'afterword',
      parts: [{ kind: 'text', text: '後' }],
    },
  ]);
});

// TR-103: an empty document maps no source elements.
test('TestNarouPageSourceElements_EmptyDocument_Read_EmptyMap', () => {
  expect(narouPage.readSourceElements(pageAt(''), '1').size).toBe(0);
});
