import { TranslationError } from '@/domain/translation';

/** The options of one retried operation. */
export interface RetryOptions {
  /** The total number of attempts, 3 by default. */
  attempts?: number;
  /** Waits for the given milliseconds; injected so a test never sleeps. */
  sleep: (ms: number) => Promise<void>;
  /** The timeout of one attempt, 60 s by default. */
  timeoutMs?: number;
  /** Stops the retries when it aborts. */
  signal?: AbortSignal;
}

/** Returns whether an error is retryable (TR-18, TR-20). */
function isRetryable(error: unknown): boolean {
  return (
    error instanceof TranslationError &&
    (error.code === 'rate-limit' || error.code === 'timeout' || error.code === 'provider')
  );
}

/** Returns the delay before the next attempt: the provider's, or 1 s then 2 s. */
function retryDelayMs(attempt: number, error: unknown): number {
  if (error instanceof TranslationError && error.retryAfterMs !== undefined) {
    return error.retryAfterMs;
  }
  return 1000 * 2 ** (attempt - 1);
}

/** Runs one attempt with its timeout and the external signal. */
async function runAttempt<T>(
  attempt: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  externalSignal: AbortSignal | undefined,
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => {
    controller.abort(new DOMException('attempt timed out', 'TimeoutError'));
  }, timeoutMs);
  const onAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal?.aborted === true) {
    onAbort();
  } else {
    externalSignal?.addEventListener('abort', onAbort, { once: true });
  }
  try {
    return await attempt(controller.signal);
  } finally {
    clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', onAbort);
  }
}

/**
 * Runs an attempt up to `attempts` times, retrying only the retryable errors
 * of TR-18: 1 s then 2 s of backoff, or the provider's Retry-After. A user
 * cancel through the external signal stops the retries.
 */
export async function withRetry<T>(
  attempt: (signal: AbortSignal) => Promise<T>,
  { attempts = 3, sleep, timeoutMs = 60_000, signal }: RetryOptions,
): Promise<T> {
  const cancelled = () => signal?.aborted === true;
  let attemptNumber = 1;
  for (;;) {
    try {
      return await runAttempt(attempt, timeoutMs, signal);
    } catch (error) {
      if (cancelled() || attemptNumber >= attempts || !isRetryable(error)) {
        throw error;
      }
      await sleep(retryDelayMs(attemptNumber, error));
      if (cancelled()) {
        throw error;
      }
      attemptNumber += 1;
    }
  }
}
