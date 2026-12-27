import { expect, test, vi } from 'vitest';
import { ProviderError } from '@/domain/failure';
import { withRetry } from './retry';

/** A sleep that records each delay. */
function recordingSleep(): { sleep: (ms: number) => Promise<void>; delays: number[] } {
  const delays: number[] = [];
  return {
    delays,
    sleep: (ms) => {
      delays.push(ms);
      return Promise.resolve();
    },
  };
}

/** An attempt that rejects with each error in turn, then resolves. */
function failingAttempt(errors: unknown[]): () => Promise<string> {
  let index = 0;
  return () => {
    const error = errors[index];
    index += 1;
    return error === undefined ? Promise.resolve('ok') : Promise.reject(error);
  };
}

// TR-18: a successful first attempt does not wait.
test('TestWithRetry_FirstAttemptSuccess_Resolved_NoSleep', async () => {
  const { sleep, delays } = recordingSleep();
  await expect(withRetry(() => Promise.resolve('ok'), { sleep })).resolves.toBe('ok');
  expect(delays).toEqual([]);
});

const retryableCases: Array<[string, ProviderError]> = [
  ['Provider', new ProviderError('provider', 'x')],
  ['RateLimit', new ProviderError('rate-limit', 'x')],
  ['Timeout', new ProviderError('timeout', 'x')],
];

// TR-18: a retryable error is retried after the first backoff.
test.each(retryableCases)('TestWithRetry_%sError_Retried_ThenResolved', async (_case, error) => {
  const { sleep, delays } = recordingSleep();
  await expect(withRetry(failingAttempt([error]), { sleep })).resolves.toBe('ok');
  expect(delays).toEqual([1000]);
});

// TR-18: the backoff is 1 s, then 2 s.
test('TestWithRetry_TwoFailures_Retried_WaitsBackoff', async () => {
  const { sleep, delays } = recordingSleep();
  const errors = [new ProviderError('provider', 'x'), new ProviderError('provider', 'x')];
  await expect(withRetry(failingAttempt(errors), { sleep })).resolves.toBe('ok');
  expect(delays).toEqual([1000, 2000]);
});

// FR-TRANS-06, FR-TRANS-09, TR-18: at most 3 attempts by default, then the failure propagates.
test('TestWithRetry_AlwaysFails_Rejected_AfterThreeAttempts', async () => {
  const { sleep, delays } = recordingSleep();
  let calls = 0;
  const attempt = () => {
    calls += 1;
    return Promise.reject(new ProviderError('provider', 'x'));
  };
  await expect(withRetry(attempt, { sleep })).rejects.toMatchObject({ code: 'provider' });
  expect(calls).toBe(3);
  expect(delays).toEqual([1000, 2000]);
});

// TR-18: Retry-After replaces the backoff.
test('TestWithRetry_RetryAfterCarried_Waited_UsesProviderDelay', async () => {
  const { sleep, delays } = recordingSleep();
  const error = new ProviderError('rate-limit', 'x', { retryAfterMs: 5000 });
  await expect(withRetry(failingAttempt([error]), { sleep })).resolves.toBe('ok');
  expect(delays).toEqual([5000]);
});

const fatalCases: Array<[string, unknown]> = [
  ['InvalidKey', new ProviderError('invalid-key', 'x')],
  ['Refused', new ProviderError('refused', 'x')],
  ['BadRequest', new ProviderError('bad-request', 'x')],
  ['Plain', new Error('x')],
];

// TR-18, TR-20: a non-retryable error is thrown at once.
test.each(fatalCases)('TestWithRetry_%sError_Rejected_NotRetried', async (_case, error) => {
  const { sleep, delays } = recordingSleep();
  let calls = 0;
  const attempt = () => {
    calls += 1;
    return Promise.reject(error);
  };
  await expect(withRetry(attempt, { sleep })).rejects.toBe(error);
  expect(calls).toBe(1);
  expect(delays).toEqual([]);
});

// TR-07: an aborted external signal stops the retries and rejects with its reason.
test('TestWithRetry_ExternalSignalAborted_Rejected_NotRetried', async () => {
  const controller = new AbortController();
  const { sleep, delays } = recordingSleep();
  let calls = 0;
  const attempt = () => {
    calls += 1;
    controller.abort();
    return Promise.reject(new ProviderError('provider', 'x'));
  };
  const rejection = await withRetry(attempt, { sleep, signal: controller.signal }).catch(
    (error: unknown) => error,
  );
  expect(rejection).toBe(controller.signal.reason);
  expect(calls).toBe(1);
  expect(delays).toEqual([]);
});

// TR-07, TR-18: a cancel racing with a timeout error rejects with the signal reason.
test('TestWithRetry_CancelRacingTimeout_Rejected_UsesSignalReason', async () => {
  const controller = new AbortController();
  const { sleep, delays } = recordingSleep();
  const attempt = () => {
    controller.abort(new DOMException('user cancelled', 'AbortError'));
    return Promise.reject(new ProviderError('timeout', 'timed out'));
  };
  const rejection = await withRetry(attempt, { sleep, signal: controller.signal }).catch(
    (error: unknown) => error,
  );
  expect(rejection).toBe(controller.signal.reason);
  expect(delays).toEqual([]);
});

// TR-07: a cancel during the backoff stops the next attempt.
test('TestWithRetry_CancelDuringSleep_Rejected_EndsWait', async () => {
  const controller = new AbortController();
  let calls = 0;
  const sleep = () => {
    controller.abort();
    return Promise.resolve();
  };
  const attempt = () => {
    calls += 1;
    return Promise.reject(new ProviderError('provider', 'x'));
  };
  const rejection = await withRetry(attempt, { sleep, signal: controller.signal }).catch(
    (error: unknown) => error,
  );
  expect(rejection).toBe(controller.signal.reason);
  expect(calls).toBe(1);
});

// TR-07: an abort settles the wait without waiting for the delay.
test('TestWithRetry_AbortDuringWait_Rejected_DoesNotWait', async () => {
  const controller = new AbortController();
  let started: () => void = () => undefined;
  const waiting = new Promise<void>((resolve) => {
    started = resolve;
  });
  const sleep = () => {
    started();
    return new Promise<void>(() => undefined);
  };
  const attempt = () => Promise.reject(new ProviderError('provider', 'x'));
  const running = withRetry(attempt, { sleep, signal: controller.signal });
  await waiting;
  controller.abort();
  const rejection = await running.catch((error: unknown) => error);
  expect(rejection).toBe(controller.signal.reason);
});

// FR-TRANS-06, TR-59: the default attempt timeout is 180 s; it does not abort at 60 s.
test('TestWithRetry_DefaultTimeout_Advanced_AbortsAt180Seconds', async () => {
  vi.useFakeTimers();
  try {
    let reason: unknown;
    const attempt = (signal: AbortSignal) =>
      new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reason = signal.reason;
          reject(signal.reason);
        });
      });
    const run = withRetry(attempt, {
      sleep: () => Promise.resolve(),
      attempts: 1,
    });
    const settled = run.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reason).toBeUndefined();
    await vi.advanceTimersByTimeAsync(119_999);
    expect(reason).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await settled;
    expect(reason).toMatchObject({ name: 'TimeoutError' });
  } finally {
    vi.useRealTimers();
  }
});

// TR-59: an attempt that exceeds its timeout is aborted with a TimeoutError reason.
test('TestWithRetry_AttemptTimeout_Rejected_AbortsSignal', async () => {
  vi.useFakeTimers();
  try {
    let reason: unknown;
    const attempt = (signal: AbortSignal) =>
      new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reason = signal.reason;
          reject(signal.reason);
        });
      });
    const run = withRetry(attempt, {
      sleep: () => Promise.resolve(),
      timeoutMs: 1000,
      attempts: 1,
    });
    const settled = run.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1000);
    await settled;
    expect(reason).toMatchObject({ name: 'TimeoutError' });
  } finally {
    vi.useRealTimers();
  }
});
