import { expect, test } from 'vitest';
import {
  FAILURE_CONCEPTS,
  issueCode,
  issueText,
  KEY_PROVIDER_ERROR_CODES,
  MODEL_LIST_PROVIDER_ERROR_CODES,
  PROVIDER_ERROR_CODES,
  ProviderError,
  StorageError,
} from './failure';

// TR-20, TR-53: a provider error keeps its code and cause.
test('TestProviderError_CodeAndCause_Constructed_Kept', () => {
  const cause = new Error('upstream');
  const error = new ProviderError('rate-limit', 'limited', { cause });
  expect(error.code).toBe('rate-limit');
  expect(error.cause).toBe(cause);
});

// TR-18: a provider error can carry the provider's retry delay.
test('TestProviderError_RetryAfterMs_Constructed_Kept', () => {
  expect(new ProviderError('rate-limit', 'limited', { retryAfterMs: 2000 }).retryAfterMs).toBe(
    2000,
  );
  expect(new ProviderError('rate-limit', 'limited').retryAfterMs).toBeUndefined();
});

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
  expect(error.failure).toEqual({
    source: 'storage',
    code: 'quota',
    recordKey: 'translation:101:202',
    detail: 'paragraphs.0.id: too_small',
  });
  expect(error.cause).toBe(cause);
});

// TR-44: an issue renders as its path and code, and an empty path uses the root label.
test('TestIssueText_Issue_Rendered_PathAndCode', () => {
  expect(issueText({ path: ['terms', 0, 1], code: 'too_small' })).toBe('terms.0.1: too_small');
  expect(issueText({ path: [], code: 'invalid_type' }, 'file')).toBe('file: invalid_type');
});

// TR-44: a custom issue's params can name its detail code; other codes stay.
test('TestIssueCode_Issue_Read_NamedOrZodCode', () => {
  expect(issueCode({ path: ['name'], code: 'custom', params: { code: 'blank' } })).toBe('blank');
  expect(issueCode({ path: ['name'], code: 'custom' })).toBe('custom');
  expect(issueCode({ path: ['name'], code: 'too_small', params: { code: 'blank' } })).toBe(
    'too_small',
  );
});

// TR-53, TR-87, TR-137: the failure model has the seven concepts and concept-specific provider codes.
test('TestFailureModel_Concepts_Read_ConceptCodeSubsets', () => {
  expect(new Set(FAILURE_CONCEPTS)).toEqual(
    new Set([
      'key',
      'model-list',
      'translation',
      'catalog',
      'settings',
      'episode-record',
      'storage',
    ]),
  );
  expect(FAILURE_CONCEPTS).toHaveLength(7);
  expect(KEY_PROVIDER_ERROR_CODES).toEqual(['invalid-key']);
  expect(PROVIDER_ERROR_CODES).toContain('refused');
  expect(MODEL_LIST_PROVIDER_ERROR_CODES).not.toContain('refused');
  for (const code of MODEL_LIST_PROVIDER_ERROR_CODES) {
    expect(PROVIDER_ERROR_CODES).toContain(code);
  }
  for (const code of PROVIDER_ERROR_CODES) {
    if (code !== 'refused') {
      expect(MODEL_LIST_PROVIDER_ERROR_CODES).toContain(code);
    }
  }
});
