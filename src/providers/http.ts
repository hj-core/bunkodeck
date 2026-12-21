import { TranslationError, type TranslationErrorCode } from '@/domain/translation';
import type { Fetch } from './types';

/** Reads a response body as JSON, or returns null when it is not JSON. */
export async function readJsonBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** Parses a JSON string, or returns null when it is not JSON. */
export function parseJsonText(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Returns the error of a malformed provider reply. */
export function newMalformedReplyError(): TranslationError {
  return new TranslationError('provider', 'provider reply is malformed');
}

/**
 * Maps a failed HTTP status to the error code of TR-20. It assumes a non-ok
 * status, so a 3xx is classified as a provider error.
 */
export function codeForStatus(status: number): TranslationErrorCode {
  switch (status) {
    case 401:
    case 403:
      return 'invalid-key';
    case 429:
      return 'rate-limit';
    default:
      return status >= 400 && status < 500 ? 'bad-request' : 'provider';
  }
}

/** Reads Retry-After (seconds or an HTTP date) as milliseconds, or undefined when invalid. */
export function readRetryAfterMs(response: Response): number | undefined {
  const value = response.headers.get('retry-after');
  if (value === null) {
    return undefined;
  }
  const seconds = Number(value);
  if (Number.isFinite(seconds)) {
    return Math.max(0, seconds * 1000);
  }
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

/**
 * Throws the mapped error of a failed HTTP status, carrying the provider's
 * retry delay when one is given.
 */
export function throwForStatus(status: number, retryAfterMs?: number): never {
  throw new TranslationError(codeForStatus(status), `provider request failed: ${status}`, {
    retryAfterMs,
  });
}

/** Sends the request with its signal, classifying a failure per TR-20. */
export async function sendRequest(
  fetch: Fetch,
  url: string,
  init: RequestInit,
  signal?: AbortSignal,
): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal });
  } catch (error) {
    if (signal?.aborted === true) {
      if (signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError') {
        throw new TranslationError('timeout', 'provider request timed out');
      }
      throw error;
    }
    throw new TranslationError('provider', 'provider request failed');
  }
}
