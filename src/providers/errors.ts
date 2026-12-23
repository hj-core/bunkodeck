import { APICallError, RetryError } from 'ai';
import { TranslationError } from '@/domain/translation';
import { codeForStatus, parseJsonText, parseRetryAfterMs, timeoutErrorOf } from './http';

/** The Retry-After of a response's headers, or undefined when they are absent or malformed. */
function retryAfterOf(headers: Record<string, string> | undefined): number | undefined {
  if (headers === undefined) {
    return undefined;
  }
  try {
    return parseRetryAfterMs(new Headers(headers).get('retry-after'));
  } catch {
    return undefined;
  }
}

/** Whether one Gemini error body names an invalid API key (TR-20). */
export function hasInvalidKeyReason(data: unknown): boolean {
  if (typeof data !== 'object' || data === null) {
    return false;
  }
  const error = (data as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const details = (error as { details?: unknown }).details;
  return (
    Array.isArray(details) &&
    details.some(
      (detail) =>
        typeof detail === 'object' &&
        detail !== null &&
        (detail as { reason?: unknown }).reason === 'API_KEY_INVALID',
    )
  );
}

/** Whether a Gemini failure names an invalid API key, in its data or its body (TR-20). */
function namesInvalidKey(error: APICallError): boolean {
  return (
    hasInvalidKeyReason(error.data) || hasInvalidKeyReason(parseJsonText(error.responseBody ?? ''))
  );
}

/**
 * Maps a caught provider failure to our error (TR-20, TR-35). The message
 * carries the HTTP status only, never the request or the response body. A
 * cancel rethrows the abort reason unchanged; a timeout becomes a timeout.
 */
export function toTranslationError(error: unknown, signal?: AbortSignal): TranslationError {
  if (signal?.aborted === true) {
    const timeout = timeoutErrorOf(signal);
    if (timeout !== null) {
      return timeout;
    }
    throw signal.reason ?? error;
  }
  if (RetryError.isInstance(error)) {
    return toTranslationError(error.lastError, signal);
  }
  if (APICallError.isInstance(error)) {
    const status = error.statusCode;
    const retryAfter = retryAfterOf(error.responseHeaders);
    if (status === 400 && namesInvalidKey(error)) {
      return new TranslationError('invalid-key', `provider request failed: ${status}`, {
        retryAfterMs: retryAfter,
      });
    }
    return new TranslationError(
      codeForStatus(status ?? 0),
      `provider request failed: ${status ?? 'unknown'}`,
      {
        retryAfterMs: retryAfter,
      },
    );
  }
  return new TranslationError('provider', 'provider request failed');
}
