import { expect, test } from 'vitest';
import { createCachedPromise } from './cached-promise';

/** A load that counts its calls and returns the given value. */
function countedLoad(value: number): { load: () => Promise<number>; calls: () => number } {
  let calls = 0;
  return {
    load: () => {
      calls += 1;
      return Promise.resolve(value);
    },
    calls: () => calls,
  };
}

// TR-63: a second read shares the first load.
test('TestCreateCachedPromise_SecondRead_Read_OneLoad', async () => {
  const cached = createCachedPromise<number>();
  const { load, calls } = countedLoad(1);
  await expect(cached.read(load)).resolves.toBe(1);
  await expect(cached.read(load)).resolves.toBe(1);
  expect(calls()).toBe(1);
});

// TR-63: a cleared promise loads again.
test('TestCreateCachedPromise_Cleared_Read_LoadsAgain', async () => {
  const cached = createCachedPromise<number>();
  const { load, calls } = countedLoad(1);
  await cached.read(load);
  cached.clear();
  await cached.read(load);
  expect(calls()).toBe(2);
});

// TR-63: a failed load is dropped, so the next read tries again.
test('TestCreateCachedPromise_Failed_Read_LoadsAgain', async () => {
  const cached = createCachedPromise<number>();
  let calls = 0;
  const failing = (): Promise<number> => {
    calls += 1;
    return Promise.reject(new Error('network'));
  };
  await expect(cached.read(failing)).rejects.toBeInstanceOf(Error);
  await expect(cached.read(failing)).rejects.toBeInstanceOf(Error);
  expect(calls).toBe(2);
});

// TR-63: a cleared in-flight load does not repopulate the cache when it resolves.
test('TestCreateCachedPromise_ClearedInFlight_Resolved_KeptCleared', async () => {
  const cached = createCachedPromise<number>();
  let resolve: (value: number) => void = () => {};
  const pending = cached.read(() => new Promise((done) => (resolve = done)));
  cached.clear();
  resolve(1);
  await pending;
  const { load, calls } = countedLoad(2);
  await expect(cached.read(load)).resolves.toBe(2);
  expect(calls()).toBe(1);
});

// TR-63: clearing one pending load keeps a newer cached one.
test('TestCreateCachedPromise_ClearPending_Newer_Kept', async () => {
  const cached = createCachedPromise<number>();
  let resolve: (value: number) => void = () => {};
  const older = cached.read(() => new Promise((done) => (resolve = done)));
  cached.clear(older);
  const newer = cached.read(() => Promise.resolve(2));
  resolve(1);
  await older;
  await expect(cached.read(() => Promise.resolve(3))).resolves.toBe(2);
  expect(newer).toBeDefined();
});

// TR-63: concurrent reads share one load.
test('TestCreateCachedPromise_ConcurrentReads_Read_OneLoad', async () => {
  const cached = createCachedPromise<number>();
  let resolve: (value: number) => void = () => {};
  let calls = 0;
  const load = (): Promise<number> => {
    calls += 1;
    return new Promise((done) => {
      resolve = done;
    });
  };
  const first = cached.read(load);
  const second = cached.read(load);
  resolve(1);
  await expect(first).resolves.toBe(1);
  await expect(second).resolves.toBe(1);
  expect(calls).toBe(1);
});

// TR-63: a rejected pending load does not remove a newer cached one.
test('TestCreateCachedPromise_ClearPendingRejected_NewerPromise_Kept', async () => {
  const cached = createCachedPromise<number>();
  let reject: (reason: Error) => void = () => {};
  const older = cached.read(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
  );
  cached.clear(older);
  const newer = cached.read(() => Promise.resolve(2));
  reject(new Error('network'));
  await expect(older).rejects.toBeInstanceOf(Error);
  await expect(newer).resolves.toBe(2);
  await expect(cached.read(() => Promise.resolve(3))).resolves.toBe(2);
});

// TR-63: a successful cached value is reused until the TTL expires, then refetched.
test('TestCreateCachedPromise_Success_Expired_Refetches', async () => {
  let clock = 0;
  const cached = createCachedPromise<number>({ ttlMs: 300_000, now: () => clock });
  let calls = 0;
  const load = (): Promise<number> => Promise.resolve(++calls);
  await expect(cached.read(load)).resolves.toBe(1);
  clock = 299_999;
  await expect(cached.read(load)).resolves.toBe(1);
  expect(calls).toBe(1);
  clock = 300_000;
  await expect(cached.read(load)).resolves.toBe(2);
  expect(calls).toBe(2);
});

// TR-63: the TTL runs from successful completion, not from the read.
test('TestCreateCachedPromise_SlowSuccess_Expired_FromCompletion', async () => {
  let clock = 0;
  const cached = createCachedPromise<number>({ ttlMs: 300_000, now: () => clock });
  let resolve: (value: number) => void = () => {};
  let calls = 0;
  const load = (): Promise<number> => {
    calls += 1;
    return new Promise((done) => {
      resolve = done;
    });
  };
  const pending = cached.read(load);
  clock = 200_000;
  resolve(1);
  await expect(pending).resolves.toBe(1);
  clock = 499_999;
  await expect(cached.read(() => Promise.resolve(2))).resolves.toBe(1);
  expect(calls).toBe(1);
  clock = 500_000;
  await expect(cached.read(() => Promise.resolve(2))).resolves.toBe(2);
});

// TR-63: a failed expiry refetch is not cached, so the next read loads again.
test('TestCreateCachedPromise_ExpiredFailure_NextRead_LoadsAgain', async () => {
  let clock = 0;
  const cached = createCachedPromise<number>({ ttlMs: 300_000, now: () => clock });
  let calls = 0;
  const count = (): number => {
    calls += 1;
    return calls;
  };
  await expect(cached.read(() => Promise.resolve(count()))).resolves.toBe(1);
  clock = 300_000;
  await expect(
    cached.read(() => {
      calls += 1;
      return Promise.reject(new Error('network'));
    }),
  ).rejects.toBeInstanceOf(Error);
  await expect(cached.read(() => Promise.resolve(count()))).resolves.toBe(3);
  expect(calls).toBe(3);
});
