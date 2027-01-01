import { expect, test } from 'vitest';
import {
  type EpisodeRecordKeyInput,
  type EpisodeTitle,
  episodeParagraphs,
  episodeRecordKey,
  episodeRecordPrefix,
  type Paragraph,
  type SourceText,
} from './translation';

const base: EpisodeRecordKeyInput = {
  kind: 'translation',
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
};

const variants: Array<[string, EpisodeRecordKeyInput]> = [
  ['Kind', { ...base, kind: 'checkpoint' }],
  ['Site', { ...base, site: 'narou' }],
  ['WorkID', { ...base, workId: '102' }],
  ['EpisodeID', { ...base, episodeId: '203' }],
];

// TR-22: the key is a pure function of its input.
test('TestEpisodeRecordKey_SameInput_Computed_Stable', () => {
  expect(episodeRecordKey(base)).toBe(episodeRecordKey({ ...base }));
});

// TR-22: every component takes part in the key.
test.each(variants)('TestEpisodeRecordKey_Changed%s_Computed_DifferentKey', (_case, variant) => {
  expect(episodeRecordKey(variant)).not.toBe(episodeRecordKey(base));
});

// TR-22: the translation and the checkpoint use their own prefixes.
test('TestEpisodeRecordKey_EachKind_Computed_Prefixed', () => {
  expect(episodeRecordKey({ ...base, kind: 'translation' })).toBe('translation:kakuyomu:101:202');
  expect(episodeRecordKey({ ...base, kind: 'checkpoint' })).toBe('checkpoint:kakuyomu:101:202');
});

// TR-22: each record kind has its own key prefix.
test('TestEpisodeRecordPrefix_EachKind_Returned_Prefixed', () => {
  expect(episodeRecordPrefix('translation')).toBe('translation:');
  expect(episodeRecordPrefix('checkpoint')).toBe('checkpoint:');
});

// TR-09: shaped source items share id, section and text, with the title and paragraph sections distinct.
test('TestSourceText_SharedShape_Checked_MatchesSectionItems', () => {
  const shared: SourceText = {
    id: '202:body:0',
    section: 'body',
    text: '本文',
  };
  const title: EpisodeTitle = { id: '202:title', section: 'title', text: '第一話' };
  const paragraph: Paragraph = { ...shared, section: 'afterword' };
  expect(shared).toEqual({ id: '202:body:0', section: 'body', text: '本文' });
  expect(title.section).toBe('title');
  expect(paragraph.section).toBe('afterword');
});

// TR-09: episode paragraphs are ordered preface, body, afterword.
test('TestEpisodeParagraphs_Sections_Returned_InEpisodeOrder', () => {
  const preface: Paragraph = { id: '202:preface:0', section: 'preface', text: '前書き' };
  const body: Paragraph = { id: '202:body:0', section: 'body', text: '本文' };
  const afterword: Paragraph = { id: '202:afterword:0', section: 'afterword', text: '後書き' };
  expect(
    episodeParagraphs({
      preface: [preface],
      body: [body],
      afterword: [afterword],
    }).map((paragraph) => paragraph.id),
  ).toEqual(['202:preface:0', '202:body:0', '202:afterword:0']);
});
