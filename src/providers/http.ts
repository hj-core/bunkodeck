import { ProviderError, type ProviderErrorCode } from '@/domain/failure';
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
export function newMalformedReplyError(): ProviderError {
  return new ProviderError('provider', 'provider reply is malformed');
}

/**
 * Maps a failed HTTP status to the error code of TR-20. It assumes a non-ok
 * status, so a 3xx is classified as a provider error.
 */
export function codeForStatus(status: number): ProviderErrorCode {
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

/** The longest Retry-After honoured, 5 minutes (TR-18). */
export const MAX_RETRY_AFTER_MS = 5 * 60_000;

/** The timeout of one model-list request, 30 s (TR-63). */
export const MODEL_LIST_TIMEOUT_MS = 30_000;

/** Parses Retry-After (seconds or an HTTP date) as milliseconds, or undefined when blank or invalid. */
export function parseRetryAfterMs(value: string | null): number | undefined {
  if (value === null || value.trim() === '') {
    return undefined;
  }
  const seconds = Number(value);
  if (Number.isFinite(seconds)) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, seconds * 1000));
  }
  const date = Date.parse(value);
  return Number.isNaN(date)
    ? undefined
    : Math.min(MAX_RETRY_AFTER_MS, Math.max(0, date - Date.now()));
}

/** Reads Retry-After from a response, as milliseconds. */
export function readRetryAfterMs(response: Response): number | undefined {
  return parseRetryAfterMs(response.headers.get('retry-after'));
}

/** Reads Retry-After from a header record, as milliseconds, or undefined when absent or malformed. */
export function retryAfterOf(headers: Record<string, string> | undefined): number | undefined {
  if (headers === undefined) {
    return undefined;
  }
  try {
    return parseRetryAfterMs(new Headers(headers).get('retry-after'));
  } catch {
    return undefined;
  }
}

/**
 * Throws the mapped error of a failed HTTP status, carrying the provider's
 * retry delay when one is given.
 */
export function throwForStatus(status: number, retryAfterMs?: number): never {
  throw new ProviderError(codeForStatus(status), `provider request failed: ${status}`, {
    retryAfterMs,
  });
}

/** The timeout error of an aborted attempt, or null when it was another abort (TR-20, TR-59). */
export function timeoutErrorOf(signal: AbortSignal): ProviderError | null {
  return signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError'
    ? new ProviderError('timeout', 'provider request timed out')
    : null;
}

/**
 * Sends one model-list request with its timeout (TR-63). The timeout aborts it
 * as a TimeoutError, which maps to the timeout code (TR-20).
 */
export async function sendListRequest(
  fetch: Fetch,
  url: string,
  init: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('model list timed out', 'TimeoutError'));
  }, MODEL_LIST_TIMEOUT_MS);
  try {
    return await sendRequest(fetch, url, init, controller.signal);
  } finally {
    clearTimeout(timer);
  }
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
      const timeout = timeoutErrorOf(signal);
      if (timeout !== null) {
        throw timeout;
      }
      throw error;
    }
    throw new ProviderError('provider', 'provider request failed');
  }
}
