import { expect, test } from 'vitest';
import { isRecordKeyPart, StorageError } from './storage';

// TR-44: a storage error keeps its code, record, detail and cause.
test('TestStorageError_QuotaCode_Constructed_Kept', () => {
  const cause = new Error('quota exceeded');
  const error = new StorageError('quota', 'translation:101:202', 'quota exceeded', {
    cause,
    detail: 'paragraphs.0.id: too_small',
  });
  expect(error.code).toBe('quota');
  expect(error.recordKey).toBe('translation:101:202');
  expect(error.detail).toBe('paragraphs.0.id: too_small');
  expect(error.cause).toBe(cause);
  expect(error.name).toBe('StorageError');
});

const partCases: Array<[string, string, boolean]> = [
  ['WorkId', '101', true],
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
