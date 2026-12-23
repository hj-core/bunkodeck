import { expect, test, vi } from 'vitest';
import { TranslationError, type TranslationErrorCode } from '@/domain/translation';
import {
  codeForStatus,
  readRetryAfterMs,
  sendRequest,
  throwForStatus,
  timeoutErrorOf,
} from './http';
import type { Fetch } from './types';

const statusCases: Array<[number, TranslationErrorCode]> = [
  [401, 'invalid-key'],
  [403, 'invalid-key'],
  [429, 'rate-limit'],
  [400, 'bad-request'],
  [404, 'bad-request'],
  [500, 'provider'],
  [302, 'provider'],
];

// TR-20: a failed status maps to its error code.
test('TestCodeForStatus_StatusCode_Mapped_ErrorCode', () => {
  for (const [status, code] of statusCases) {
    expect(codeForStatus(status), String(status)).toBe(code);
  }
});

// TR-20: a thrown status carries the mapped code and the retry delay.
test('TestThrowForStatus_RateLimit_Thrown_CarriesDelay', () => {
  const failure: unknown = (() => {
    try {
      throwForStatus(429, 1500);
    } catch (error) {
      return error;
    }
  })();
  expect(failure).toBeInstanceOf(TranslationError);
  expect(failure).toMatchObject({ code: 'rate-limit', retryAfterMs: 1500 });
});

// TR-18: Retry-After reads seconds, an HTTP date and an invalid value.
test('TestReadRetryAfterMs_Header_Mapped_Milliseconds', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-12-21T00:00:00Z'));
    const cases: Array<[string | null, number | undefined]> = [
      ['2', 2000],
      ['Mon, 21 Dec 2026 00:00:05 GMT', 5000],
      ['Wed, 21 Oct 2015 07:28:00 GMT', 0],
      ['9999', 300000],
      ['', undefined],
      ['   ', undefined],
      ['soon', undefined],
      [null, undefined],
    ];
    for (const [header, expected] of cases) {
      const response = new Response('', {
        headers: header === null ? {} : { 'retry-after': header },
      });
      expect(readRetryAfterMs(response), String(header)).toBe(expected);
    }
  } finally {
    vi.useRealTimers();
  }
});

// TR-18: only a TimeoutError abort is a timeout; another abort returns null.
test('TestTimeoutErrorOf_Signal_Mapped_TimeoutOrNull', () => {
  const timeout = new AbortController();
  timeout.abort(new DOMException('timed out', 'TimeoutError'));
  expect(timeoutErrorOf(timeout.signal)).toMatchObject({ code: 'timeout' });
  const cancel = new AbortController();
  cancel.abort();
  expect(timeoutErrorOf(cancel.signal)).toBeNull();
});

// TR-07, TR-20: a timeout abort maps to the timeout code.
test('TestSendRequest_TimeoutAbort_Sent_RejectedAsTimeout', async () => {
  const controller = new AbortController();
  controller.abort(new DOMException('timed out', 'TimeoutError'));
  const fetch: Fetch = () => Promise.reject(controller.signal.reason);
  await expect(
    sendRequest(fetch, 'https://example.test', {}, controller.signal),
  ).rejects.toMatchObject({ code: 'timeout' });
});

// TR-20: a network failure maps to the provider code.
test('TestSendRequest_NetworkFailure_Sent_RejectedAsProvider', async () => {
  const fetch: Fetch = () => Promise.reject(new TypeError('fetch failed'));
  await expect(sendRequest(fetch, 'https://example.test', {})).rejects.toMatchObject({
    code: 'provider',
  });
});
