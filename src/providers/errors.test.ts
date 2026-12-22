import { APICallError, RetryError } from 'ai';
import { expect, test } from 'vitest';
import { TranslationError, type TranslationErrorCode } from '@/domain/translation';
import { toTranslationError } from './errors';

const apiKey = 'sk-placeholder-key';
const prompt = 'この段落を翻訳してください。';

/** Builds an API call error carrying a body marker and the key, to prove they never surface. */
function apiError(options: {
  status?: number;
  headers?: Record<string, string>;
  data?: unknown;
  body?: string;
}): APICallError {
  return new APICallError({
    message: 'failed',
    url: 'https://opencode.ai/inference/openai/v1/chat/completions',
    requestBodyValues: { messages: [{ role: 'user', content: prompt }] },
    statusCode: options.status,
    responseHeaders: options.headers,
    responseBody: options.body ?? `body-marker ${apiKey}`,
    data: options.data,
  });
}

const statusCases: Array<[string, number, TranslationErrorCode]> = [
  ['Unauthorized', 401, 'invalid-key'],
  ['Forbidden', 403, 'invalid-key'],
  ['RateLimited', 429, 'rate-limit'],
  ['ServerError', 500, 'provider'],
  ['BadRequest', 400, 'bad-request'],
];

// TR-20: an SDK HTTP failure maps by its status.
test.each(statusCases)('TestToTranslationError_%sStatus_Mapped_Code', (_case, status, code) => {
  expect(toTranslationError(apiError({ status }))).toMatchObject({ code });
});

// TR-20, TR-18: malformed response headers never change the status mapping.
test('TestToTranslationError_MalformedHeaders_Mapped_NoRetryAfter', () => {
  const malformed = { 'retry-after': '1', 'bad\nname': 'x' };
  expect(toTranslationError(apiError({ status: 401, headers: malformed }))).toMatchObject({
    code: 'invalid-key',
  });
  expect(
    toTranslationError(apiError({ status: 429, headers: malformed })).retryAfterMs,
  ).toBeUndefined();
});

const retryAfterCases: Array<[string, string, string, number | undefined]> = [
  ['Seconds', 'Retry-After', '2', 2000],
  ['LowercaseSeconds', 'retry-after', '2', 2000],
  ['PastDate', 'Retry-After', 'Wed, 21 Oct 2015 07:28:00 GMT', 0],
  ['Invalid', 'Retry-After', 'soon', undefined],
];

// TR-18: Retry-After from the SDK response headers becomes retryAfterMs, in any case.
test.each(retryAfterCases)(
  'TestToTranslationError_%sRetryAfter_Mapped_CarriesDelay',
  (_case, name, header, expected) => {
    const error = apiError({ status: 429, headers: { [name]: header } });
    expect(toTranslationError(error)).toMatchObject({ code: 'rate-limit', retryAfterMs: expected });
  },
);

// TR-20: a 400 whose Gemini data names an invalid key is an invalid key.
test('TestToTranslationError_GeminiInvalidKey_Mapped_InvalidKey', () => {
  const data = { error: { details: [{ reason: 'API_KEY_INVALID' }] } };
  expect(toTranslationError(apiError({ status: 400, data }))).toMatchObject({
    code: 'invalid-key',
  });
});

// TR-20, TR-35: a Gemini invalid key named only in the response body still maps, without the body.
test('TestToTranslationError_GeminiInvalidKeyBody_Mapped_InvalidKey', () => {
  const error = apiError({
    status: 400,
    body: `{"error":{"message":"body-marker ${apiKey}","details":[{"reason":"API_KEY_INVALID"}]}}`,
  });
  const mapped = toTranslationError(error);
  expect(mapped).toMatchObject({ code: 'invalid-key' });
  expect(mapped.message).not.toContain('body-marker');
  expect(mapped.message).not.toContain(apiKey);
  expect(mapped.message).not.toContain(prompt);
});

// TR-20: a retry error is unwrapped to its last failure, with its code and delay.
test('TestToTranslationError_RetryError_Mapped_UnwrapsLastError', () => {
  const error = new RetryError({
    message: 'failed after 3 attempts',
    reason: 'maxRetriesExceeded',
    errors: [new Error('first'), apiError({ status: 429, headers: { 'retry-after': '2' } })],
  });
  expect(toTranslationError(error)).toMatchObject({ code: 'rate-limit', retryAfterMs: 2000 });
});

// TR-20: a failure that is not an SDK HTTP error is a provider error.
test('TestToTranslationError_UnknownFailure_Mapped_Provider', () => {
  expect(toTranslationError(new TypeError('fetch failed'))).toMatchObject({ code: 'provider' });
});

// TR-07: a timeout abort maps to timeout, not to the generic provider error.
test('TestToTranslationError_TimeoutReason_Mapped_Timeout', () => {
  const controller = new AbortController();
  controller.abort(new DOMException('timed out', 'TimeoutError'));
  expect(toTranslationError(controller.signal.reason, controller.signal)).toMatchObject({
    code: 'timeout',
  });
});

// TR-07: a user cancel rethrows the abort reason unchanged.
test('TestToTranslationError_CancelReason_Mapped_Rethrown', () => {
  const controller = new AbortController();
  controller.abort();
  let thrown: unknown;
  try {
    toTranslationError(controller.signal.reason, controller.signal);
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBe(controller.signal.reason);
});

// TR-35, NFR-PRIV-02: the mapped message carries the status, never the key, the prompt or the body.
test('TestToTranslationError_ApiFailure_Mapped_MessageLeaksNothing', () => {
  const error = apiError({ status: 500 });
  const mapped = toTranslationError(error);
  expect(mapped).toBeInstanceOf(TranslationError);
  expect(mapped.message).toContain('500');
  expect(mapped.message).not.toContain(apiKey);
  expect(mapped.message).not.toContain(prompt);
  expect(mapped.message).not.toContain('body-marker');
});
