import { expect, test } from 'vitest';
import { isSiteId } from './site';

const cases: Array<[string, string, boolean]> = [
  ['Kakuyomu', 'kakuyomu', true],
  ['Narou', 'narou', true],
  ['Unknown', 'syosetu', false],
  ['Empty', '', false],
  ['Uppercase', 'Kakuyomu', false],
];

// TR-22: the site is `kakuyomu` or `narou`, in lowercase.
test.each(cases)('TestIsSiteId_%s_Checked_MatchesSupportedList', (_case, value, expected) => {
  expect(isSiteId(value)).toBe(expected);
});
