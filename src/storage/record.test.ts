import { expect, test } from 'vitest';
import { StorageError } from '@/domain/failure';
import { z } from '@/schemas/zod';
import { parseStored } from './record';

/** The error a synchronous call throws, or undefined when it throws none. */
function caughtError(call: () => unknown): unknown {
  try {
    call();
    return undefined;
  } catch (reason) {
    return reason;
  }
}

// TR-44: a valid value is returned parsed.
test('TestParseStored_ValidValue_Parsed_Returned', () => {
  expect(parseStored(z.object({ name: z.string() }), { name: 'x', extra: 1 }, 'settings')).toEqual({
    name: 'x',
  });
});

// TR-44: several issues are joined with their paths and codes.
test('TestParseStored_MultipleIssues_Parsed_DetailJoined', () => {
  const failure = caughtError(() =>
    parseStored(
      z.object({ name: z.string(), count: z.number() }),
      { count: 'x', name: 42 },
      'settings',
    ),
  );
  expect((failure as StorageError).detail?.split('; ').sort()).toEqual([
    'count: invalid_type',
    'name: invalid_type',
  ]);
});

// FR-STOR-01, TR-44, TR-35, TR-84: a failed parse names its record and carries the issue paths, never the value.
test('TestParseStored_InvalidValue_Parsed_ThrowsCorruptWithDetail', () => {
  const secret = 'sk-secret-1234';
  const failure = caughtError(() =>
    parseStored(z.object({ name: z.string() }), { name: 42, key: secret }, 'settings'),
  );
  expect(failure).toBeInstanceOf(StorageError);
  const error = failure as StorageError;
  expect(error.code).toBe('corrupt');
  expect(error.recordKey).toBe('settings');
  expect(error.detail).toBe('name: invalid_type');
  expect(error.message).not.toContain(secret);
  expect(error.detail).not.toContain(secret);
});
