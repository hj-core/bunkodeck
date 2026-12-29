import { APICallError, RetryError } from 'ai';
import { ProviderError } from '@/domain/failure';
import { codeForStatus, retryAfterOf, timeoutErrorOf } from './http';

/**
 * Maps a caught provider failure to our error (TR-20, TR-35). The message
 * carries the HTTP status only, never the request or the response body. A
 * cancel rethrows the abort reason unchanged; a timeout becomes a timeout.
 */
export function toProviderError(error: unknown, signal?: AbortSignal): ProviderError {
  if (signal?.aborted === true) {
    const timeout = timeoutErrorOf(signal);
    if (timeout !== null) {
      return timeout;
    }
    throw signal.reason ?? error;
  }
  if (RetryError.isInstance(error)) {
    return toProviderError(error.lastError, signal);
  }
  if (APICallError.isInstance(error)) {
    const status = error.statusCode;
    return new ProviderError(
      codeForStatus(status ?? 0),
      `provider request failed: ${status ?? 'unknown'}`,
      {
        retryAfterMs: retryAfterOf(error.responseHeaders),
      },
    );
  }
  return new ProviderError('provider', 'provider request failed');
}
