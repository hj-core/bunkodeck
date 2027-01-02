import { expect, test } from 'vitest';
import type { ProviderReply } from '@/domain/provider';
import type { ProviderGateway } from '@/providers/registry';
import { createKeepAlive, KEEP_ALIVE_INTERVAL_MS, keepAliveProviderCalls } from './keepalive';

/** One scheduled fake interval. */
interface FakeInterval {
  readonly callback: () => void;
  readonly intervalMs: number;
  cleared: boolean;
}

/** Fake interval functions the keep-alive can schedule and clear. */
function fakeTimers(): {
  intervals: FakeInterval[];
  timers: {
    setInterval(callback: () => void, intervalMs: number): unknown;
    clearInterval(handle: unknown): void;
  };
  tick(): void;
} {
  const intervals: FakeInterval[] = [];
  return {
    intervals,
    timers: {
      setInterval(callback, intervalMs) {
        const interval: FakeInterval = { callback, intervalMs, cleared: false };
        intervals.push(interval);
        return interval;
      },
      clearInterval(handle) {
        (handle as FakeInterval).cleared = true;
      },
    },
    tick() {
      for (const interval of intervals) {
        if (!interval.cleared) {
          interval.callback();
        }
      }
    },
  };
}

/** One deferred value, for controlling when an operation settles. */
function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** Lets the ping's promise chain run without a timer. */
async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

// TR-56: a pending operation starts one 20 s interval and pings until it settles.
test('TestCreateKeepAlive_PendingOperation_Started_SchedulesInterval', async () => {
  const fake = fakeTimers();
  let pings = 0;
  const keepAlive = createKeepAlive({
    ping: () => {
      pings += 1;
    },
    timers: fake.timers,
  });
  const operation = deferred<string>();
  const running = keepAlive.run(() => operation.promise);

  expect(fake.intervals).toHaveLength(1);
  expect(fake.intervals[0]?.intervalMs).toBe(KEEP_ALIVE_INTERVAL_MS);
  expect(KEEP_ALIVE_INTERVAL_MS).toBe(20_000);

  fake.tick();
  await flush();
  expect(pings).toBe(1);

  operation.resolve('done');
  await expect(running).resolves.toBe('done');
  expect(fake.intervals[0]?.cleared).toBe(true);
  fake.tick();
  await flush();
  expect(pings).toBe(1);
});

// TR-56: a throwing timer leaves no active leak, so the next operation starts the interval normally.
test('TestCreateKeepAlive_FirstStartThrows_Retried_StartsInterval', async () => {
  let attempts = 0;
  let clears = 0;
  let interval: FakeInterval | undefined;
  const timers = {
    setInterval(callback: () => void, intervalMs: number): unknown {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('timer failed');
      }
      interval = { callback, intervalMs, cleared: false };
      return interval;
    },
    clearInterval(handle: unknown): void {
      clears += 1;
      (handle as FakeInterval).cleared = true;
    },
  };
  const keepAlive = createKeepAlive({ ping: () => undefined, timers });
  let firstOperationCalled = false;
  await expect(
    keepAlive.run(() => {
      firstOperationCalled = true;
      return Promise.resolve('first');
    }),
  ).rejects.toThrow('timer failed');
  expect(firstOperationCalled).toBe(false);
  expect(attempts).toBe(1);
  expect(clears).toBe(0);

  const operation = deferred<string>();
  const running = keepAlive.run(() => operation.promise);
  expect(attempts).toBe(2);
  expect(interval?.intervalMs).toBe(KEEP_ALIVE_INTERVAL_MS);
  operation.resolve('done');
  await expect(running).resolves.toBe('done');
  expect(clears).toBe(1);
  expect(interval?.cleared).toBe(true);
});

// TR-56: concurrent operations share one interval and clear it after the last settles.
test('TestCreateKeepAlive_TwoConcurrentOperations_Started_OneSharedInterval', async () => {
  const fake = fakeTimers();
  let pings = 0;
  const keepAlive = createKeepAlive({
    ping: () => {
      pings += 1;
    },
    timers: fake.timers,
  });
  const first = deferred<string>();
  const second = deferred<string>();
  const firstRun = keepAlive.run(() => first.promise);
  const secondRun = keepAlive.run(() => second.promise);

  expect(fake.intervals).toHaveLength(1);
  first.resolve('one');
  await expect(firstRun).resolves.toBe('one');
  expect(fake.intervals[0]?.cleared).toBe(false);
  fake.tick();
  await flush();
  expect(pings).toBe(1);

  second.resolve('two');
  await expect(secondRun).resolves.toBe('two');
  expect(fake.intervals[0]?.cleared).toBe(true);
});

// TR-56: a rejected operation clears the interval.
test('TestCreateKeepAlive_OperationRejected_Settled_ClearsInterval', async () => {
  const fake = fakeTimers();
  const keepAlive = createKeepAlive({ ping: () => undefined, timers: fake.timers });
  const running = keepAlive.run(() => Promise.reject(new Error('provider failed')));
  await expect(running).rejects.toThrow('provider failed');
  expect(fake.intervals).toHaveLength(1);
  expect(fake.intervals[0]?.cleared).toBe(true);
});

// TR-56: a cancelled operation clears the interval.
test('TestCreateKeepAlive_OperationCancelled_Settled_ClearsInterval', async () => {
  const fake = fakeTimers();
  const keepAlive = createKeepAlive({ ping: () => undefined, timers: fake.timers });
  const running = keepAlive.run(() => Promise.reject(new DOMException('cancelled', 'AbortError')));
  await expect(running).rejects.toMatchObject({ name: 'AbortError' });
  expect(fake.intervals[0]?.cleared).toBe(true);
});

// TR-56: a throwing or rejecting ping does not reject or stop the operation.
test('TestCreateKeepAlive_PingFails_PendingOperation_Continues', async () => {
  const fake = fakeTimers();
  let pings = 0;
  const keepAlive = createKeepAlive({
    ping: () => {
      pings += 1;
      if (pings === 1) {
        throw new Error('ping threw');
      }
      return Promise.reject(new Error('ping rejected'));
    },
    timers: fake.timers,
  });
  const operation = deferred<string>();
  const running = keepAlive.run(() => operation.promise);

  fake.tick();
  await flush();
  fake.tick();
  await flush();
  expect(pings).toBe(2);
  expect(fake.intervals[0]?.cleared).toBe(false);

  operation.resolve('done');
  await expect(running).resolves.toBe('done');
  expect(fake.intervals[0]?.cleared).toBe(true);
});

/** A minimal gateway whose translate call waits on a deferred reply. */
function fakeGateway(reply: Promise<ProviderReply>): ProviderGateway {
  return {
    list: () => [],
    listModels: () => Promise.resolve([]),
    clearModels: () => undefined,
    translate: () => reply,
    cancel: () => undefined,
  };
}

// TR-56: model-list calls do not start the keep-alive interval.
test('TestKeepAliveProviderCalls_ModelList_Read_LeavesNoInterval', async () => {
  const fake = fakeTimers();
  const keepAlive = createKeepAlive({ ping: () => undefined, timers: fake.timers });
  const gateway = keepAliveProviderCalls(
    fakeGateway(Promise.resolve({ translations: [] })),
    keepAlive,
  );

  await expect(gateway.listModels('opencode-go')).resolves.toEqual([]);
  expect(fake.intervals).toHaveLength(0);
});

// TR-56, TR-63, TR-117: a wrapped model-list call forwards its refresh option without keep-alive.
test('TestKeepAliveProviderCalls_ModelListRefresh_Forwarded_Options', async () => {
  const fake = fakeTimers();
  const keepAlive = createKeepAlive({ ping: () => undefined, timers: fake.timers });
  const calls: Array<{ provider: string; refresh: boolean | undefined }> = [];
  const gateway = keepAliveProviderCalls(
    {
      list: () => [],
      listModels: (provider, options) => {
        calls.push({ provider, refresh: options?.refresh });
        return Promise.resolve(['m1']);
      },
      clearModels: () => undefined,
      translate: () => Promise.resolve({ translations: [] }),
      cancel: () => undefined,
    },
    keepAlive,
  );

  await expect(gateway.listModels('opencode-go', { refresh: true })).resolves.toEqual(['m1']);
  expect(calls).toEqual([{ provider: 'opencode-go', refresh: true }]);
  expect(fake.intervals).toHaveLength(0);
});

// TR-56: a wrapped translate call starts the interval and returns the gateway reply.
test('TestKeepAliveProviderCalls_Translate_Started_StartsIntervalAndClears', async () => {
  const fake = fakeTimers();
  const keepAlive = createKeepAlive({ ping: () => undefined, timers: fake.timers });
  const reply = deferred<ProviderReply>();
  const gateway = keepAliveProviderCalls(fakeGateway(reply.promise), keepAlive);
  const running = gateway.translate({
    requestId: 'run:0',
    model: { provider: 'opencode-go', model: 'm1' },
    messages: [{ role: 'user', content: 'translate' }],
  });

  expect(fake.intervals).toHaveLength(1);
  reply.resolve({ translations: [{ id: '202:0', text: '訳' }] });
  await expect(running).resolves.toEqual({
    translations: [{ id: '202:0', text: '訳' }],
  });
  expect(fake.intervals[0]?.cleared).toBe(true);
});
