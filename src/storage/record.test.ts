import { expect, test } from 'vitest';
import { z } from 'zod';
import { StorageError } from '@/domain/storage';
import { issueText, parseStored } from './record';

// TR-44: a valid value is returned parsed.
test('TestParseStored_ValidValue_Parsed_Returned', () => {
  expect(parseStored(z.object({ name: z.string() }), { name: 'x', extra: 1 }, 'settings')).toEqual({
    name: 'x',
  });
});

// TR-44: an issue renders as its path and code, and an empty path uses the root label.
test('TestIssueText_Issue_Rendered_PathAndCode', () => {
  expect(issueText({ path: ['terms', 0, 1], code: 'too_small' })).toBe('terms.0.1: too_small');
  expect(issueText({ path: [], code: 'invalid_type' }, 'file')).toBe('file: invalid_type');
});

// TR-44: several issues are joined in schema order, each with its path and code.
test('TestParseStored_MultipleIssues_Parsed_DetailJoined', () => {
  const failure: unknown = (() => {
    try {
      parseStored(
        z.object({ name: z.string(), count: z.number() }),
        { count: 'x', name: 42 },
        'settings',
      );
      return undefined;
    } catch (reason) {
      return reason;
    }
  })();
  expect((failure as StorageError).detail).toBe('name: invalid_type; count: invalid_type');
});

// TR-44, TR-35: a failed parse names its record and carries the issue paths, never the value.
test('TestParseStored_InvalidValue_Parsed_ThrowsCorruptWithDetail', () => {
  const secret = 'sk-secret-1234';
  const failure: unknown = (() => {
    try {
      parseStored(z.object({ name: z.string() }), { name: 42, key: secret }, 'settings');
      return undefined;
    } catch (reason) {
      return reason;
    }
  })();
  expect(failure).toBeInstanceOf(StorageError);
  const error = failure as StorageError;
  expect(error.code).toBe('corrupt');
  expect(error.recordKey).toBe('settings');
  expect(error.detail).toBe('name: invalid_type');
  expect(error.message).not.toContain(secret);
  expect(error.detail).not.toContain(secret);
});
