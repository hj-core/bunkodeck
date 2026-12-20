import { expect, test, vi } from 'vitest';
import { StorageError } from '@/domain/storage';
import { chromeStorageArea, type RawStorageLocal } from './area';

/** A raw storage of spies, with `get` returning `read` and `getKeys` returning `keys`. */
function spyLocal(read: Record<string, unknown>, keys: string[]) {
  return {
    get: vi.fn(() => Promise.resolve(read)),
    set: vi.fn(() => Promise.resolve()),
    remove: vi.fn(() => Promise.resolve()),
    getKeys: vi.fn(() => Promise.resolve(keys)),
    getBytesInUse: vi.fn(() => Promise.resolve(5)),
    QUOTA_BYTES: 10,
  };
}

// TDD-001 §7: every area call is forwarded to the raw storage with its arguments.
test('TestChromeStorageArea_Calls_Forwarded_KeepsArguments', async () => {
  const local = spyLocal({ 'catalog:101': { version: 1 } }, ['catalog:101']);
  const area = chromeStorageArea(local);
  await expect(area.get(['catalog:101'])).resolves.toEqual({ 'catalog:101': { version: 1 } });
  await area.set({ 'catalog:101': { version: 2 } });
  await area.remove(['catalog:101']);
  await expect(area.keys()).resolves.toEqual(['catalog:101']);
  await expect(area.getBytesInUse()).resolves.toBe(5);
  expect(area.quotaBytes()).toBe(10);
  expect(local.get).toHaveBeenCalledWith(['catalog:101']);
  expect(local.set).toHaveBeenCalledWith({ 'catalog:101': { version: 2 } });
  expect(local.remove).toHaveBeenCalledWith(['catalog:101']);
  expect(local.getKeys).toHaveBeenCalledWith();
  expect(local.getBytesInUse).toHaveBeenCalledWith(null);
});

// TR-24, TR-44: keys come from getKeys, and no stored value is read.
test('TestChromeStorageArea_Keys_Read_WithoutReadingValues', async () => {
  const local = spyLocal({ 'key:opencode-go': 'sk-secret' }, ['key:opencode-go']);
  await expect(chromeStorageArea(local).keys()).resolves.toEqual(['key:opencode-go']);
  expect(local.getKeys).toHaveBeenCalledWith();
  expect(local.get).not.toHaveBeenCalled();
});

const failureCases: Array<
  [string, 'get' | 'set' | 'remove' | 'getKeys' | 'getBytesInUse', unknown, string, string]
> = [
  ['ReadRejected', 'get', new Error('boom'), 'unavailable', 'storage operation failed'],
  ['WriteRejected', 'set', new Error('boom'), 'unavailable', 'storage operation failed'],
  ['QuotaWrite', 'set', new Error('QUOTA_BYTES quota exceeded'), 'quota', 'storage quota exceeded'],
  ['RemoveRejected', 'remove', new Error('boom'), 'unavailable', 'storage operation failed'],
  ['KeysRejected', 'getKeys', new Error('boom'), 'unavailable', 'storage operation failed'],
  ['BytesRejected', 'getBytesInUse', new Error('boom'), 'unavailable', 'storage operation failed'],
  ['NonErrorRejection', 'get', 'oops', 'unknown', 'unknown storage failure'],
];

/** A storage whose named method rejects with `error`. */
function failingLocal(method: string, error: unknown): RawStorageLocal {
  const reject = () => Promise.reject(error);
  return {
    get: method === 'get' ? reject : () => Promise.resolve({}),
    set: method === 'set' ? reject : () => Promise.resolve(),
    remove: method === 'remove' ? reject : () => Promise.resolve(),
    getKeys: method === 'getKeys' ? reject : () => Promise.resolve([]),
    getBytesInUse: method === 'getBytesInUse' ? reject : () => Promise.resolve(0),
    QUOTA_BYTES: 10,
  };
}

// TR-35, TR-44: a rejection maps to its code and fixed message, which hides the cause.
test.each(failureCases)(
  'TestChromeStorageArea_%s_Called_MapsError',
  async (_case, method, error, code, message) => {
    const area = chromeStorageArea(failingLocal(method, error));
    const calls = {
      get: () => area.get(null),
      set: () => area.set({}),
      remove: () => area.remove([]),
      getKeys: () => area.keys(),
      getBytesInUse: () => area.getBytesInUse(),
    };
    const failure: unknown = await calls[method]().catch((reason: unknown) => reason);
    expect(failure).toBeInstanceOf(StorageError);
    const mapped = failure as StorageError;
    expect(mapped.code).toBe(code);
    expect(mapped.recordKey).toBe('storage');
    expect(mapped.message).toBe(message);
    expect(mapped.message).not.toContain(error instanceof Error ? error.message : String(error));
  },
);

// TR-44: a failed read of one key names its record.
test('TestChromeStorageArea_GetKey_Rejected_RecordIsKey', async () => {
  const failure: unknown = await chromeStorageArea(failingLocal('get', new Error('boom')))
    .get(['catalog:101'])
    .catch((reason: unknown) => reason);
  expect((failure as StorageError).recordKey).toBe('catalog:101');
});

// TR-44: a failed read of one key string names its record.
test('TestChromeStorageArea_GetKeyString_Rejected_RecordIsKey', async () => {
  const failure: unknown = await chromeStorageArea(failingLocal('get', new Error('boom')))
    .get('catalog:101')
    .catch((reason: unknown) => reason);
  expect((failure as StorageError).recordKey).toBe('catalog:101');
});

// TR-44: a failed one-key remove names its key.
test('TestChromeStorageArea_RemoveOneKey_Rejected_RecordIsKey', async () => {
  const failure: unknown = await chromeStorageArea(failingLocal('remove', new Error('boom')))
    .remove(['checkpoint:101:202'])
    .catch((reason: unknown) => reason);
  expect((failure as StorageError).recordKey).toBe('checkpoint:101:202');
});

// TR-44: a failed multi-key read names every key it targeted.
test('TestChromeStorageArea_GetManyKeys_Rejected_RecordIsKeys', async () => {
  const failure: unknown = await chromeStorageArea(failingLocal('get', new Error('boom')))
    .get(['catalog:101', 'catalog:102'])
    .catch((reason: unknown) => reason);
  expect((failure as StorageError).recordKey).toBe('catalog:101, catalog:102');
});

// TR-44: a failed one-item write names its key.
test('TestChromeStorageArea_SetOneItem_Rejected_RecordIsKey', async () => {
  const failure: unknown = await chromeStorageArea(failingLocal('set', new Error('boom')))
    .set({ 'catalog:101': {} })
    .catch((reason: unknown) => reason);
  expect((failure as StorageError).recordKey).toBe('catalog:101');
});

// TR-44: a failed many-item write names every key it targeted.
test('TestChromeStorageArea_SetTwoItems_Rejected_RecordIsKeys', async () => {
  const failure: unknown = await chromeStorageArea(failingLocal('set', new Error('boom')))
    .set({ 'key:opencode-zen': 'sk', 'keyHint:opencode-zen': {} })
    .catch((reason: unknown) => reason);
  expect((failure as StorageError).recordKey).toBe('key:opencode-zen, keyHint:opencode-zen');
});

// TR-44: a failed remove names every key it targeted.
test('TestChromeStorageArea_RemoveTwoKeys_Rejected_RecordIsKeys', async () => {
  const failure: unknown = await chromeStorageArea(failingLocal('remove', new Error('boom')))
    .remove(['translation:101:202', 'checkpoint:101:202'])
    .catch((reason: unknown) => reason);
  expect((failure as StorageError).recordKey).toBe('translation:101:202, checkpoint:101:202');
});
