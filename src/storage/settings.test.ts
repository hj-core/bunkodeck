import { expect, test } from 'vitest';
import { apiKeyRecordKey, keyHintRecordKey, SETTINGS_KEY, type Settings } from '@/domain/settings';
import { StorageError } from '@/domain/storage';
import { memoryArea } from './memory-area.fixture';
import { createSettingsStore, readApiKey } from './settings';

const settings: Settings = {
  version: 2,
  view: 'bilingual',
  activeModel: { provider: 'opencode-zen', model: 'm1' },
  defaultStyle: '預設風格',
};

// TR-23: an absent settings record reads as null.
test('TestSettingsStoreRead_Absent_Read_Null', async () => {
  await expect(createSettingsStore(memoryArea()).read()).resolves.toBeNull();
});

// TR-23, TR-50: a version 1 settings record has no migration and reads as corrupt.
test('TestSettingsStoreRead_VersionOne_Read_ThrowsCorrupt', async () => {
  const area = memoryArea({
    settings: { version: 1, view: 'bilingual', activeModel: null, defaultStyle: 'x' },
  });
  await expect(createSettingsStore(area).read()).rejects.toMatchObject({ code: 'corrupt' });
});

// TR-23: settings round-trip under their fixed key.
test('TestSettingsStoreWrite_Settings_Written_ReadBack', async () => {
  const area = memoryArea();
  const store = createSettingsStore(area);
  await store.write(settings);
  expect(area.values.get(SETTINGS_KEY)).toEqual(settings);
  await expect(store.read()).resolves.toEqual(settings);
});

// TR-24, NFR-PRIV-02: the key is written, and the hint carries only its last 4 characters.
test('TestSettingsStoreWriteKey_Key_Written_HintOnly', async () => {
  const area = memoryArea();
  const store = createSettingsStore(area);
  await store.writeKey('opencode-zen', 'sk-secret-1234');
  expect(area.values.get(apiKeyRecordKey('opencode-zen'))).toBe('sk-secret-1234');
  await expect(store.readKeyHint('opencode-zen')).resolves.toEqual({
    version: 1,
    present: true,
    last4: '1234',
  });
});

// TR-24, NFR-PRIV-02: reading a hint reads only the hint key, never the key.
test('TestSettingsStoreReadKeyHint_KeySaved_Read_HintKeyOnly', async () => {
  const area = memoryArea();
  const store = createSettingsStore(area);
  await store.writeKey('opencode-zen', 'sk-secret-1234');
  area.reads.length = 0;
  await store.readKeyHint('opencode-zen');
  expect(area.reads).toEqual([[keyHintRecordKey('opencode-zen')]]);
});

// TR-37: deleting a key removes the key and its hint.
test('TestSettingsStoreDeleteKey_KeySaved_Deleted_FromBoth', async () => {
  const area = memoryArea();
  const store = createSettingsStore(area);
  await store.writeKey('opencode-zen', 'sk-secret-1234');
  await store.deleteKey('opencode-zen');
  expect(area.values.has(apiKeyRecordKey('opencode-zen'))).toBe(false);
  await expect(store.readKeyHint('opencode-zen')).resolves.toEqual({
    version: 1,
    present: false,
    last4: '',
  });
});

// TR-23, TR-35: a corrupt value is a corrupt error with a fixed message.
test('TestSettingsStoreRead_CorruptValue_Read_ThrowsCorrupt', async () => {
  const area = memoryArea({ settings: { version: 2, view: 'bilingual', defaultStyle: 'x' } });
  const failure: unknown = await createSettingsStore(area)
    .read()
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).recordKey).toBe(SETTINGS_KEY);
  expect((failure as StorageError).detail).toBe('activeModel: invalid_type');
  expect((failure as StorageError).message).toBe('corrupt stored value');
});

// TR-24: a corrupt hint is derived from the key record, and the hint is written.
test('TestSettingsStoreDeriveKeyHint_KeySaved_Derived_HintWritten', async () => {
  const area = memoryArea({
    'key:opencode-zen': 'sk-secret-1234',
    'keyHint:opencode-zen': { version: 1 },
  });
  await expect(createSettingsStore(area).deriveKeyHint('opencode-zen')).resolves.toEqual({
    version: 1,
    present: true,
    last4: '1234',
  });
  expect(area.values.get(keyHintRecordKey('opencode-zen'))).toEqual({
    version: 1,
    present: true,
    last4: '1234',
  });
});

// TR-24: a failed hint write still returns the derived hint.
test('TestSettingsStoreDeriveKeyHint_WriteFails_Derived_HintReturned', async () => {
  const area = memoryArea({ 'key:opencode-zen': 'sk-secret-1234' });
  area.set = () => Promise.reject(new Error('boom'));
  await expect(createSettingsStore(area).deriveKeyHint('opencode-zen')).resolves.toEqual({
    version: 1,
    present: true,
    last4: '1234',
  });
});

// TR-24, TR-44: a corrupt key record is a corrupt error naming the key, and nothing is written.
test('TestSettingsStoreDeriveKeyHint_KeyCorrupt_Derived_ThrowsCorrupt', async () => {
  const area = memoryArea({ 'key:opencode-zen': 42, 'keyHint:opencode-zen': { version: 1 } });
  const failure: unknown = await createSettingsStore(area)
    .deriveKeyHint('opencode-zen')
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).recordKey).toBe(apiKeyRecordKey('opencode-zen'));
  expect(area.values.get('keyHint:opencode-zen')).toEqual({ version: 1 });
});

// TR-24, TR-44: a key shorter than 4 characters cannot produce a valid hint and is corrupt.
test('TestSettingsStoreDeriveKeyHint_KeyShort_Derived_ThrowsCorrupt', async () => {
  const failure: unknown = await createSettingsStore(memoryArea({ 'key:opencode-zen': 'abc' }))
    .deriveKeyHint('opencode-zen')
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).recordKey).toBe(apiKeyRecordKey('opencode-zen'));
  expect((failure as StorageError).detail).toBe('value: too_small');
});

// TR-24, TR-44: an empty key record cannot produce a valid hint and is corrupt.
test('TestSettingsStoreDeriveKeyHint_KeyEmpty_Derived_ThrowsCorrupt', async () => {
  const failure: unknown = await createSettingsStore(memoryArea({ 'key:opencode-zen': '' }))
    .deriveKeyHint('opencode-zen')
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).detail).toBe('value: too_small');
});

// TR-24: an absent key gives the absent hint without a write.
test('TestSettingsStoreDeriveKeyHint_KeyAbsent_Derived_AbsentHintNoWrite', async () => {
  const area = memoryArea();
  const writes: string[] = [];
  const originalSet = area.set.bind(area);
  area.set = (items) => {
    writes.push(...Object.keys(items));
    return originalSet(items);
  };
  await expect(createSettingsStore(area).deriveKeyHint('opencode-zen')).resolves.toEqual({
    version: 1,
    present: false,
    last4: '',
  });
  expect(writes).toEqual([]);
});

// TR-44: a storage rejection propagates from the store.
test('TestSettingsStoreWrite_AreaRejects_Write_Propagates', async () => {
  const failure = new StorageError('unavailable', 'settings', 'storage operation failed');
  const area = memoryArea();
  area.set = () => Promise.reject(failure);
  await expect(createSettingsStore(area).write(settings)).rejects.toBe(failure);
});

// TR-24: the worker path reads a saved key.
test('TestReadAPIKey_KeySaved_Read_Key', async () => {
  const area = memoryArea();
  await createSettingsStore(area).writeKey('opencode-zen', 'sk-secret-1234');
  await expect(readApiKey(area, 'opencode-zen')).resolves.toBe('sk-secret-1234');
});

// TR-24: an absent key reads as null.
test('TestReadAPIKey_Absent_Read_Null', async () => {
  await expect(readApiKey(memoryArea(), 'opencode-zen')).resolves.toBeNull();
});

// TR-44: a non-string stored key is corrupt.
test('TestReadAPIKey_CorruptValue_Read_ThrowsCorrupt', async () => {
  const area = memoryArea({ 'key:opencode-zen': 42 });
  const failure: unknown = await readApiKey(area, 'opencode-zen').catch(
    (reason: unknown) => reason,
  );
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).detail).toBe('value: invalid_type');
  expect((failure as StorageError).message).toBe('corrupt stored value');
});

// TR-44: an empty stored key is corrupt for its length, not its type.
test('TestReadAPIKey_EmptyValue_Read_ThrowsCorruptTooSmall', async () => {
  const failure: unknown = await readApiKey(
    memoryArea({ 'key:opencode-zen': '' }),
    'opencode-zen',
  ).catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).detail).toBe('value: too_small');
});

// TR-24: a key shorter than the minimum is corrupt for its length.
test('TestReadAPIKey_ShortValue_Read_ThrowsCorruptTooSmall', async () => {
  const failure: unknown = await readApiKey(
    memoryArea({ 'key:opencode-zen': 'abc' }),
    'opencode-zen',
  ).catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).detail).toBe('value: too_small');
});

// TR-24: a key of the minimum length reads.
test('TestReadAPIKey_MinimumLength_Read_Key', async () => {
  await expect(
    readApiKey(memoryArea({ 'key:opencode-zen': 'abcd' }), 'opencode-zen'),
  ).resolves.toBe('abcd');
});
