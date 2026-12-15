import { expect, test } from 'vitest';
import { StorageError } from '@/domain/errors';
import type { Settings } from '@/domain/types';
import { apiKeyRecordKey, keyHintRecordKey, SETTINGS_KEY } from '@/pipeline/record-key';
import { memoryArea } from './memory-area.fixture';
import { createSettingsStore, readApiKey } from './settings';

const settings: Settings = {
  version: 1,
  activeModel: { provider: 'openai', model: 'm1' },
  view: 'bilingual',
};

// TR-23: an absent settings record reads as null.
test('TestSettingsStoreRead_Absent_Read_Null', async () => {
  await expect(createSettingsStore(memoryArea()).read()).resolves.toBeNull();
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
  await store.writeKey('openai', 'sk-secret-1234');
  expect(area.values.get(apiKeyRecordKey('openai'))).toBe('sk-secret-1234');
  await expect(store.readKeyHint('openai')).resolves.toEqual({
    version: 1,
    present: true,
    last4: '1234',
  });
});

// TR-24, NFR-PRIV-02: reading a hint reads only the hint key, never the key.
test('TestSettingsStoreReadKeyHint_KeySaved_Read_HintKeyOnly', async () => {
  const area = memoryArea();
  const store = createSettingsStore(area);
  await store.writeKey('openai', 'sk-secret-1234');
  area.reads.length = 0;
  await store.readKeyHint('openai');
  expect(area.reads).toEqual([[keyHintRecordKey('openai')]]);
});

// TR-37: deleting a key removes the key and its hint.
test('TestSettingsStoreDeleteKey_KeySaved_Deleted_FromBoth', async () => {
  const area = memoryArea();
  const store = createSettingsStore(area);
  await store.writeKey('openai', 'sk-secret-1234');
  await store.deleteKey('openai');
  expect(area.values.has(apiKeyRecordKey('openai'))).toBe(false);
  await expect(store.readKeyHint('openai')).resolves.toEqual({
    version: 1,
    present: false,
    last4: '',
  });
});

// TR-23, TR-35: a corrupt value is a corrupt error with a fixed message.
test('TestSettingsStoreRead_CorruptValue_Read_ThrowsCorrupt', async () => {
  const area = memoryArea({ settings: { version: 1, view: 'bilingual' } });
  const failure: unknown = await createSettingsStore(area)
    .read()
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).message).toBe('corrupt stored value');
});

// TR-44: a storage rejection propagates from the store.
test('TestSettingsStoreWrite_AreaRejects_Write_Propagates', async () => {
  const failure = new StorageError('unavailable', 'storage operation failed');
  const area = memoryArea();
  area.set = () => Promise.reject(failure);
  await expect(createSettingsStore(area).write(settings)).rejects.toBe(failure);
});

// TR-24: the worker path reads a saved key.
test('TestReadAPIKey_KeySaved_Read_Key', async () => {
  const area = memoryArea();
  await createSettingsStore(area).writeKey('openai', 'sk-secret-1234');
  await expect(readApiKey(area, 'openai')).resolves.toBe('sk-secret-1234');
});

// TR-24: an absent key reads as null.
test('TestReadAPIKey_Absent_Read_Null', async () => {
  await expect(readApiKey(memoryArea(), 'openai')).resolves.toBeNull();
});

// TR-44: a non-string stored key is corrupt.
test('TestReadAPIKey_CorruptValue_Read_ThrowsCorrupt', async () => {
  const area = memoryArea({ 'key:openai': 42 });
  const failure: unknown = await readApiKey(area, 'openai').catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).message).toBe('corrupt stored value');
});
