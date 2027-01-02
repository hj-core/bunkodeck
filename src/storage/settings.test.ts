import { expect, test } from 'vitest';
import { StorageError } from '@/domain/failure';
import { apiKeyRecordKey, keyHintRecordKey, SETTINGS_KEY, type Settings } from '@/domain/settings';
import { memoryArea } from './memory-area.fixture';
import { createSettingsReader, createSettingsStore, readApiKey } from './settings';

const settings: Settings = {
  version: 2,
  view: 'bilingual',
  activeModel: { provider: 'opencode-zen', model: 'm1' },
  defaultStyle: '預設風格',
};

// TR-23, TR-135: an absent settings record reads as null.
test('TestSettingsStoreRead_Absent_Read_Null', async () => {
  await expect(createSettingsStore(memoryArea()).read()).resolves.toBeNull();
});

// TR-24, TR-67, NFR-PRIV-02: the read-only settings reader reads only the settings record, never keys.
test('TestSettingsReader_KeyRecordsPresent_Read_ReadsSettingsKeyOnly', async () => {
  const area = memoryArea({
    [SETTINGS_KEY]: settings,
    [apiKeyRecordKey('opencode')]: 'sk-secret-1234',
    [keyHintRecordKey('opencode')]: { version: 1, present: true, last4: '1234' },
  });
  const reader = createSettingsReader(area);
  expect(Object.keys(reader)).toEqual(['read']);
  await expect(reader.read()).resolves.toEqual(settings);
  expect(area.reads).toEqual([[SETTINGS_KEY]]);
});

// FR-STOR-01, TR-23, TR-50, TR-135: a version 1 settings record has no migration and reads as corrupt.
test('TestSettingsStoreRead_VersionOne_Read_ThrowsCorrupt', async () => {
  const area = memoryArea({
    settings: { version: 1, view: 'bilingual', activeModel: null, defaultStyle: 'x' },
  });
  await expect(createSettingsStore(area).read()).rejects.toMatchObject({ code: 'corrupt' });
});

// TR-23, TR-50: settings round-trip under their fixed key.
test('TestSettingsStoreWrite_Settings_Written_ReadBack', async () => {
  const area = memoryArea();
  const store = createSettingsStore(area);
  await store.write(settings);
  expect(area.values.get(SETTINGS_KEY)).toEqual(settings);
  await expect(store.read()).resolves.toEqual(settings);
});

// FR-KEY-01, FR-KEY-02, TR-24, TR-66, NFR-PRIV-02: the key is written, and the hint carries only its last 4 characters.
test('TestSettingsStoreWriteKey_Key_Written_HintOnly', async () => {
  const area = memoryArea();
  const store = createSettingsStore(area);
  await store.writeKey('opencode', 'sk-secret-1234');
  expect(area.values.get(apiKeyRecordKey('opencode'))).toBe('sk-secret-1234');
  await expect(store.readKeyHint('opencode')).resolves.toEqual({
    version: 1,
    present: true,
    last4: '1234',
  });
});

// FR-KEY-02, TR-24, TR-66, NFR-PRIV-02: reading a hint reads only the hint key, never the key.
test('TestSettingsStoreReadKeyHint_KeySaved_Read_HintKeyOnly', async () => {
  const area = memoryArea();
  const store = createSettingsStore(area);
  await store.writeKey('opencode', 'sk-secret-1234');
  area.reads.length = 0;
  await store.readKeyHint('opencode');
  expect(area.reads).toEqual([[keyHintRecordKey('opencode')]]);
});

// FR-KEY-08, FR-KEY-09, FR-KEY-17, TR-37: deleting a key removes the key and its hint.
test('TestSettingsStoreDeleteKey_KeySaved_Deleted_FromBoth', async () => {
  const area = memoryArea();
  const store = createSettingsStore(area);
  await store.writeKey('opencode', 'sk-secret-1234');
  await store.deleteKey('opencode');
  expect(area.values.has(apiKeyRecordKey('opencode'))).toBe(false);
  await expect(store.readKeyHint('opencode')).resolves.toEqual({
    version: 1,
    present: false,
    last4: '',
  });
});

// FR-STOR-01, TR-23, TR-35, TR-44, TR-135: a corrupt value is a corrupt error.
test('TestSettingsStoreRead_CorruptValue_Read_ThrowsCorrupt', async () => {
  const area = memoryArea({ settings: { version: 2, view: 'bilingual', defaultStyle: 'x' } });
  const failure: unknown = await createSettingsStore(area)
    .read()
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).recordKey).toBe(SETTINGS_KEY);
  expect((failure as StorageError).detail).toBe('activeModel: invalid_type');
});

// FR-KEY-02, TR-24, TR-66: a corrupt hint is derived from the key record, and the hint is written.
test('TestSettingsStoreDeriveKeyHint_KeySaved_Derived_HintWritten', async () => {
  const area = memoryArea({
    'key:opencode': 'sk-secret-1234',
    'keyHint:opencode': { version: 1 },
  });
  await expect(createSettingsStore(area).deriveKeyHint('opencode')).resolves.toEqual({
    version: 1,
    present: true,
    last4: '1234',
  });
  expect(area.values.get(keyHintRecordKey('opencode'))).toEqual({
    version: 1,
    present: true,
    last4: '1234',
  });
});

// FR-KEY-02, TR-24, TR-66: a failed hint write still returns the derived hint.
test('TestSettingsStoreDeriveKeyHint_WriteFails_Derived_HintReturned', async () => {
  const area = memoryArea({ 'key:opencode': 'sk-secret-1234' });
  area.set = () => Promise.reject(new Error('boom'));
  await expect(createSettingsStore(area).deriveKeyHint('opencode')).resolves.toEqual({
    version: 1,
    present: true,
    last4: '1234',
  });
});

// FR-KEY-02, TR-24, TR-44, TR-66: a corrupt key record is a corrupt error naming the key, and nothing is written.
test('TestSettingsStoreDeriveKeyHint_KeyCorrupt_Derived_ThrowsCorrupt', async () => {
  const area = memoryArea({ 'key:opencode': 42, 'keyHint:opencode': { version: 1 } });
  const failure: unknown = await createSettingsStore(area)
    .deriveKeyHint('opencode')
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).recordKey).toBe(apiKeyRecordKey('opencode'));
  expect(area.values.get('keyHint:opencode')).toEqual({ version: 1 });
});

// FR-KEY-02, TR-24, TR-44, TR-68, TR-66: a key shorter than 4 characters cannot produce a valid hint and is corrupt.
test('TestSettingsStoreDeriveKeyHint_KeyShort_Derived_ThrowsCorrupt', async () => {
  const failure: unknown = await createSettingsStore(memoryArea({ 'key:opencode': 'abc' }))
    .deriveKeyHint('opencode')
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).recordKey).toBe(apiKeyRecordKey('opencode'));
  expect((failure as StorageError).detail).toBe('value: too_small');
});

// FR-KEY-02, TR-24, TR-44, TR-68, TR-66: an empty key record cannot produce a valid hint and is corrupt.
test('TestSettingsStoreDeriveKeyHint_KeyEmpty_Derived_ThrowsCorrupt', async () => {
  const failure: unknown = await createSettingsStore(memoryArea({ 'key:opencode': '' }))
    .deriveKeyHint('opencode')
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).detail).toBe('value: too_small');
});

// FR-KEY-02, TR-24, TR-66: an absent key gives and writes the absent hint.
test('TestSettingsStoreDeriveKeyHint_KeyAbsent_Derived_AbsentHint', async () => {
  const area = memoryArea();
  await expect(createSettingsStore(area).deriveKeyHint('opencode')).resolves.toEqual({
    version: 1,
    present: false,
    last4: '',
  });
  expect(area.values.get(keyHintRecordKey('opencode'))).toEqual({
    version: 1,
    present: false,
    last4: '',
  });
});

// FR-KEY-02, TR-24, TR-66: a corrupt hint with no key heals by writing the absent hint.
test('TestSettingsStoreDeriveKeyHint_CorruptHintAbsentKey_Derived_AbsentHintWritten', async () => {
  const area = memoryArea({ 'keyHint:opencode': { version: 1 } });
  await expect(createSettingsStore(area).deriveKeyHint('opencode')).resolves.toEqual({
    version: 1,
    present: false,
    last4: '',
  });
  expect(area.values.get(keyHintRecordKey('opencode'))).toEqual({
    version: 1,
    present: false,
    last4: '',
  });
});

// FR-KEY-02, TR-24, TR-66, TR-68: a minimum-length key still derives and writes its hint.
test('TestSettingsStoreDeriveKeyHint_MinimumLengthKey_Derived_HintWritten', async () => {
  const area = memoryArea({ 'key:opencode': 'abcd' });
  await expect(createSettingsStore(area).deriveKeyHint('opencode')).resolves.toEqual({
    version: 1,
    present: true,
    last4: 'abcd',
  });
  expect(area.values.get(keyHintRecordKey('opencode'))).toEqual({
    version: 1,
    present: true,
    last4: 'abcd',
  });
});

// FR-KEY-01, TR-24: writeKey keeps no minimum-length guard.
test('TestSettingsStoreWriteKey_ShortKey_Written_NoGuard', async () => {
  const area = memoryArea();
  await createSettingsStore(area).writeKey('opencode', 'abc');
  expect(area.values.get(apiKeyRecordKey('opencode'))).toBe('abc');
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
  await createSettingsStore(area).writeKey('opencode', 'sk-secret-1234');
  await expect(readApiKey(area, 'opencode')).resolves.toBe('sk-secret-1234');
});

// FR-KEY-03, TR-24: replacing a saved key writes the new key and hint.
test('TestSettingsStoreWriteKey_Replaced_Written_HintUpdated', async () => {
  const area = memoryArea();
  const store = createSettingsStore(area);
  await store.writeKey('opencode', 'sk-first-1111');
  await store.writeKey('opencode', 'sk-second-2222');
  await expect(readApiKey(area, 'opencode')).resolves.toBe('sk-second-2222');
  await expect(store.readKeyHint('opencode')).resolves.toEqual({
    version: 1,
    present: true,
    last4: '2222',
  });
});

// FR-KEY-01, TR-22, TR-24: the Vercel key saves and reads its hint under key:vercel.
test('TestSettingsStoreWriteKey_VercelKey_Saved_StoredWithHint', async () => {
  const area = memoryArea();
  const store = createSettingsStore(area);
  await store.writeKey('vercel', 'sk-vercel-9876');
  expect(area.values.get(apiKeyRecordKey('vercel'))).toBe('sk-vercel-9876');
  await expect(store.readKeyHint('vercel')).resolves.toEqual({
    version: 1,
    present: true,
    last4: '9876',
  });
  await expect(readApiKey(area, 'vercel')).resolves.toBe('sk-vercel-9876');
});

// FR-KEY-08, TR-22, TR-24, TR-37: deleting the Vercel key removes key:vercel and leaves an absent hint.
test('TestSettingsStoreDeleteKey_VercelKeySaved_Deleted_KeyRemovedHintAbsent', async () => {
  const area = memoryArea();
  const store = createSettingsStore(area);
  await store.writeKey('vercel', 'sk-vercel-9876');
  await store.deleteKey('vercel');
  expect(area.values.has(apiKeyRecordKey('vercel'))).toBe(false);
  await expect(store.readKeyHint('vercel')).resolves.toEqual({
    version: 1,
    present: false,
    last4: '',
  });
});

// TR-24: an absent key reads as null.
test('TestReadAPIKey_Absent_Read_Null', async () => {
  await expect(readApiKey(memoryArea(), 'opencode')).resolves.toBeNull();
});

// FR-STOR-01, TR-44, TR-135: a non-string stored key is corrupt.
test('TestReadAPIKey_CorruptValue_Read_ThrowsCorrupt', async () => {
  const area = memoryArea({ 'key:opencode': 42 });
  const failure: unknown = await readApiKey(area, 'opencode').catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).detail).toBe('value: invalid_type');
});

// TR-44, TR-68: an empty stored key is corrupt for its length, not its type.
test('TestReadAPIKey_EmptyValue_Read_ThrowsCorruptTooSmall', async () => {
  const failure: unknown = await readApiKey(memoryArea({ 'key:opencode': '' }), 'opencode').catch(
    (reason: unknown) => reason,
  );
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).detail).toBe('value: too_small');
});

// TR-24, TR-68: a key shorter than the minimum is corrupt for its length.
test('TestReadAPIKey_ShortValue_Read_ThrowsCorruptTooSmall', async () => {
  const failure: unknown = await readApiKey(
    memoryArea({ 'key:opencode': 'abc' }),
    'opencode',
  ).catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).detail).toBe('value: too_small');
});

// TR-24, TR-68: a key of the minimum length reads.
test('TestReadAPIKey_MinimumLength_Read_Key', async () => {
  await expect(readApiKey(memoryArea({ 'key:opencode': 'abcd' }), 'opencode')).resolves.toBe(
    'abcd',
  );
});
