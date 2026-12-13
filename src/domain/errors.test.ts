import { expect, test } from 'vitest';
import { StorageError, TranslationError } from './errors';

// TR-20: a translation error keeps its code and cause.
test('TestTranslationError_CodeAndCause_Constructed_Kept', () => {
  const cause = new Error('upstream');
  const error = new TranslationError('rate-limit', 'limited', { cause });
  expect(error.code).toBe('rate-limit');
  expect(error.cause).toBe(cause);
  expect(error.name).toBe('TranslationError');
});

// TR-44: a storage error keeps its code and cause.
test('TestStorageError_QuotaCode_Constructed_Kept', () => {
  const cause = new Error('quota exceeded');
  const error = new StorageError('quota', 'quota exceeded', { cause });
  expect(error.code).toBe('quota');
  expect(error.cause).toBe(cause);
  expect(error.name).toBe('StorageError');
});
