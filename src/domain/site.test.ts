import { expect, test } from 'vitest';
import {
  afterwordParagraphId,
  bodyParagraphId,
  episodeTitleId,
  isSiteId,
  prefaceParagraphId,
  type RawEpisodeTitle,
  type RawParagraph,
  type RawSourceText,
} from './site';

const cases: Array<[string, string, boolean]> = [
  ['Kakuyomu', 'kakuyomu', true],
  ['Narou', 'narou', true],
  ['Unknown', 'syosetu', false],
  ['Empty', '', false],
  ['Uppercase', 'Kakuyomu', false],
];

// TR-22: the site is `kakuyomu` or `narou`, in lowercase.
test.each(cases)('TestIsSiteID_%s_Checked_MatchesSupportedList', (_case, value, expected) => {
  expect(isSiteId(value)).toBe(expected);
});

// TR-92: the title item ID is the episode ID and the reserved title suffix.
test('TestEpisodeTitleID_EpisodeID_Computed_ReservedID', () => {
  expect(episodeTitleId('202')).toBe('202:title');
});

// TR-11: the preface paragraph item ID is the episode ID, section and 0-based index.
test('TestPrefaceParagraphID_EpisodeIDAndIndex_Computed_IndexedID', () => {
  expect(prefaceParagraphId('202', 0)).toBe('202:preface:0');
  expect(prefaceParagraphId('202', 12)).toBe('202:preface:12');
});

// TR-11: the body paragraph item ID is the episode ID, section and 0-based index.
test('TestBodyParagraphID_EpisodeIDAndIndex_Computed_IndexedID', () => {
  expect(bodyParagraphId('202', 0)).toBe('202:body:0');
  expect(bodyParagraphId('202', 12)).toBe('202:body:12');
});

// TR-11: the afterword paragraph item ID is the episode ID, section and 0-based index.
test('TestAfterwordParagraphID_EpisodeIDAndIndex_Computed_IndexedID', () => {
  expect(afterwordParagraphId('202', 0)).toBe('202:afterword:0');
  expect(afterwordParagraphId('202', 12)).toBe('202:afterword:12');
});

// TR-09, TR-11: raw source items share id, section and parts, with each included section matching its constructor.
test('TestRawSourceText_SharedShape_Checked_MatchesSectionItems', () => {
  const shared: RawSourceText = {
    id: bodyParagraphId('202', 0),
    section: 'body',
    parts: [{ kind: 'text', text: '本文' }],
  };
  const title: RawEpisodeTitle = {
    id: episodeTitleId('202'),
    section: 'title',
    parts: [{ kind: 'text', text: '第一話' }],
  };
  const paragraph: RawParagraph = { ...shared, section: 'preface' };
  expect(shared).toEqual({
    id: '202:body:0',
    section: 'body',
    parts: [{ kind: 'text', text: '本文' }],
  });
  expect(title.section).toBe('title');
  expect(paragraph.section).toBe('preface');
});
