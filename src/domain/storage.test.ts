import { expect, test } from 'vitest';
import { isRecordKeyPart } from './storage';

const partCases: Array<[string, string, boolean]> = [
  ['WorkID', '101', true],
  ['Ncode', 'n1234ab', true],
  ['Colon', '101:202', false],
  ['Empty', '', false],
  ['ColonOnly', ':', false],
];

// TR-22: a key part is non-empty and free of the `:` separator.
test.each(partCases)(
  'TestIsRecordKeyPart_%s_Checked_MatchesTheKeyRule',
  (_case, value, expected) => {
    expect(isRecordKeyPart(value)).toBe(expected);
  },
);
