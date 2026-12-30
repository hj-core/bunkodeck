import { expect, test } from 'vitest';
import { episodeTitleId, isSiteId, paragraphId } from './site';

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

// TR-11: the paragraph item ID is the episode ID and the 0-based index.
test('TestParagraphID_EpisodeIDAndIndex_Computed_IndexedID', () => {
  expect(paragraphId('202', 0)).toBe('202:0');
  expect(paragraphId('202', 12)).toBe('202:12');
});
