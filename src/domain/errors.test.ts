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

// TR-18: a translation error can carry the provider's retry delay.
test('TestTranslationError_RetryAfterMs_Constructed_Kept', () => {
  expect(new TranslationError('rate-limit', 'limited', { retryAfterMs: 2000 }).retryAfterMs).toBe(
    2000,
  );
  expect(new TranslationError('rate-limit', 'limited').retryAfterMs).toBeUndefined();
});

// TR-44: a storage error keeps its code and cause.
test('TestStorageError_QuotaCode_Constructed_Kept', () => {
  const cause = new Error('quota exceeded');
  const error = new StorageError('quota', 'quota exceeded', { cause });
  expect(error.code).toBe('quota');
  expect(error.cause).toBe(cause);
  expect(error.name).toBe('StorageError');
});
