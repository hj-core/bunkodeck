import { expect, test } from 'vitest';
import { StorageError, type StorageFailure } from '@/domain/failure';
import {
  errorCopy,
  failureMessage,
  failureText,
  modelListErrorCopy,
  runReporting,
} from './error-copy';

// TR-20: each translation failure code maps to its copy.
test('TestErrorCopy_Codes_Read_Message', () => {
  expect(errorCopy('invalid-key')).toBe('API 金鑰無效。');
  expect(errorCopy('rate-limit')).toBe('已達請求上限，請稍後再試。');
  expect(errorCopy('timeout')).toBe('翻譯失敗，請稍後再試。');
  expect(errorCopy('refused')).toBe('此段無法翻譯。');
  expect(errorCopy('bad-request')).toBe('翻譯失敗，請稍後再試。');
  expect(errorCopy('provider')).toBe('翻譯失敗，請稍後再試。');
});

const modelListErrors: Array<[string, Parameters<typeof modelListErrorCopy>[0], string]> = [
  ['InvalidKey', 'invalid-key', 'API 金鑰無效。'],
  ['RateLimit', 'rate-limit', '已達請求上限，請稍後再試。'],
  ['Timeout', 'timeout', '翻譯失敗，請稍後再試。'],
  ['Provider', 'provider', '翻譯失敗，請稍後再試。'],
  ['BadRequest', 'bad-request', '翻譯失敗，請稍後再試。'],
  ['Refused', 'refused', '翻譯失敗，請稍後再試。'],
];

// TR-21: a model-list failure maps C-13/C-14/C-12 and never C-28.
test.each(modelListErrors)('TestModelListErrorCopy_%s_Read_Message', (_case, code, expected) => {
  expect(modelListErrorCopy(code)).toBe(expected);
});

const failures: Array<[string, StorageFailure, string]> = [
  [
    'Corrupt',
    { source: 'storage', code: 'corrupt', recordKey: 'catalog:101', detail: 'name: too_small' },
    'catalog:101無法讀取（name: too_small），已略過。',
  ],
  [
    'CorruptWithoutDetail',
    { source: 'storage', code: 'corrupt', recordKey: 'catalog:101', detail: null },
    '翻譯失敗，請稍後再試。',
  ],
  [
    'Quota',
    { source: 'storage', code: 'quota', recordKey: 'settings', detail: null },
    '儲存空間已滿，無法儲存settings。',
  ],
  [
    'Unavailable',
    { source: 'storage', code: 'unavailable', recordKey: 'storage', detail: null },
    '翻譯失敗，請稍後再試。',
  ],
  [
    'Unknown',
    { source: 'storage', code: 'unknown', recordKey: 'storage', detail: null },
    '翻譯失敗，請稍後再試。',
  ],
];

// FR-STOR-01, FR-STOR-02: each failure maps to its message, and C-43 needs a detail.
test.each(failures)('TestFailureMessage_%s_Read_Message', (_case, failure, expected) => {
  expect(failureMessage(failure)).toBe(expected);
});

// TR-55: a concept failure chooses copy by its cause source.
test('TestFailureText_ConceptFailure_Read_CauseCopy', () => {
  expect(
    failureText({
      concept: 'translation',
      cause: { source: 'provider', code: 'invalid-key' },
    }),
  ).toBe('API 金鑰無效。');
  expect(
    failureText({
      concept: 'model-list',
      subject: { provider: 'gemini' },
      cause: { source: 'provider', code: 'rate-limit' },
    }),
  ).toBe('已達請求上限，請稍後再試。');
  expect(
    failureText({
      concept: 'key',
      subject: { provider: 'opencode-go' },
      cause: {
        source: 'storage',
        code: 'corrupt',
        recordKey: 'key:opencode-go',
        detail: 'value: invalid_type',
      },
    }),
  ).toBe('key:opencode-go無法讀取（value: invalid_type），已略過。');
});

// TR-44: a failed action reports its message and settles.
test('TestRunReporting_Action_Reported_Settled', async () => {
  const messages: string[] = [];
  let ran = 0;
  await runReporting(
    async () => {
      ran += 1;
    },
    (message) => messages.push(message),
  );
  await expect(
    runReporting(
      async () => {
        throw new Error('failed');
      },
      (message) => messages.push(message),
    ),
  ).resolves.toBeUndefined();
  expect(ran).toBe(1);
  expect(messages).toEqual(['翻譯失敗，請稍後再試。']);
});

// TR-44: a storage failure reports its storage message, not the generic one.
test('TestRunReporting_StorageError_Reported_StorageMessage', async () => {
  const messages: string[] = [];
  await runReporting(
    async () => {
      throw new StorageError('quota', 'settings', 'full');
    },
    (message) => messages.push(message),
  );
  expect(messages).toEqual(['儲存空間已滿，無法儲存settings。']);
});
