import { expect, test } from 'vitest';
import { StorageError } from '@/domain/failure';
import { episodeRecordKey, type StoredTranslation } from '@/domain/translation';
import type { StorageArea } from './area';
import { createEpisodeStore } from './episodes';
import { memoryArea } from './memory-area.fixture';

const storedTranslation: StoredTranslation = {
  version: 5,
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  translatedBy: { provider: 'opencode-go', model: 'm1' },
  episodeTitle: '訳題',
  paragraphs: [{ id: '202:body:0', text: '訳文' }],
  sourceFingerprint: 'a1b2c3d4e5f60718',
  updatedAtMs: 1,
};

// FR-CACHE-01, TR-26: a translation is written under its episode key and read back.
test('TestEpisodeStoreWriteTranslation_Record_Written_ReadBack', async () => {
  const area = memoryArea();
  const store = createEpisodeStore(area);
  await store.writeTranslation(storedTranslation);
  const key = episodeRecordKey({
    kind: 'translation',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  expect(area.values.get(key)).toEqual(storedTranslation);
  await expect(store.readTranslation(key)).resolves.toEqual(storedTranslation);
  const narou: StoredTranslation = { ...storedTranslation, site: 'narou' };
  await store.writeTranslation(narou);
  const narouKey = episodeRecordKey({
    kind: 'translation',
    site: 'narou',
    workId: '101',
    episodeId: '202',
  });
  expect(area.values.get(narouKey)).toEqual(narou);
  await expect(store.readTranslation(narouKey)).resolves.toEqual(narou);
  await expect(store.readTranslation(key)).resolves.toEqual(storedTranslation);
});

// FR-CACHE-01, TR-26: a checkpoint is written under its episode key and read back.
test('TestEpisodeStoreWriteCheckpoint_Record_Written_ReadBack', async () => {
  const area = memoryArea();
  const store = createEpisodeStore(area);
  await store.writeCheckpoint(storedTranslation);
  const key = episodeRecordKey({
    kind: 'checkpoint',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  expect(area.values.get(key)).toEqual(storedTranslation);
  await expect(store.readCheckpoint(key)).resolves.toEqual(storedTranslation);
});

// FR-CACHE-01, TR-26: a record with an unknown source fingerprint is written and read back.
test('TestEpisodeStoreWriteTranslation_NullFingerprint_Written_ReadBack', async () => {
  const area = memoryArea();
  const store = createEpisodeStore(area);
  const record = { ...storedTranslation, sourceFingerprint: null };
  await store.writeTranslation(record);
  const key = episodeRecordKey({
    kind: 'translation',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  await expect(store.readTranslation(key)).resolves.toEqual(record);
});

// FR-CACHE-01, TR-26: an absent record reads as null.
test('TestEpisodeStoreRead_AbsentKey_Read_Null', async () => {
  const store = createEpisodeStore(memoryArea());
  await expect(store.readTranslation('translation:kakuyomu:101:202')).resolves.toBeNull();
  await expect(store.readCheckpoint('checkpoint:kakuyomu:101:202')).resolves.toBeNull();
});

// FR-STOR-01, TR-26, TR-84: a record under another key is corrupt, and it stays stored.
test('TestEpisodeStoreRead_MismatchedIdentity_Read_ThrowsCorrupt', async () => {
  const key = 'translation:kakuyomu:101:202';
  const area = memoryArea({ [key]: { ...storedTranslation, episodeId: '999' } });
  const failure: unknown = await createEpisodeStore(area)
    .readTranslation(key)
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).detail).toBe('key: invalid_value');
  expect(area.values.has(key)).toBe(true);
});

// FR-STOR-01, TR-23, TR-35, TR-44, TR-84: a record that fails its schema is corrupt, and the error hides its text.
test('TestEpisodeStoreRead_CorruptValue_Read_ThrowsCorrupt', async () => {
  const novelText = 'これは壊れた記録です。';
  const key = 'translation:kakuyomu:101:202';
  const store = createEpisodeStore(memoryArea({ [key]: { version: 3, novelText } }));
  const failure: unknown = await store.readTranslation(key).catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  const error = failure as StorageError;
  expect(error.code).toBe('corrupt');
  expect(error.recordKey).toBe(key);
  expect(error.detail).toContain('workId: invalid_type');
  expect(error.message).not.toContain(novelText);
  expect(error.detail).not.toContain(novelText);
});

// FR-STOR-01, TR-23, TR-35, TR-44, TR-84: a corrupt checkpoint also raises, with its record.
test('TestEpisodeStoreReadCheckpoint_CorruptValue_Read_ThrowsCorrupt', async () => {
  const key = 'checkpoint:kakuyomu:101:202';
  const store = createEpisodeStore(memoryArea({ [key]: { version: 3 } }));
  const failure: unknown = await store.readCheckpoint(key).catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).recordKey).toBe(key);
});

// FR-STOR-01, TR-23, TR-84: versions 1 and 2 were never released and a future version has no migration.
test.each([
  ['Version1', 1],
  ['Version2', 2],
  ['FutureVersion6', 6],
] as const)('TestEpisodeStoreRead_%s_Read_ThrowsCorrupt', async (_case, version) => {
  const translationKey = 'translation:kakuyomu:101:202';
  const checkpointKey = 'checkpoint:kakuyomu:101:202';
  const area = memoryArea({
    [translationKey]: { ...storedTranslation, version },
    [checkpointKey]: { ...storedTranslation, version },
  });
  const store = createEpisodeStore(area);
  await expect(store.readTranslation(translationKey)).rejects.toBeInstanceOf(StorageError);
  await expect(store.readCheckpoint(checkpointKey)).rejects.toBeInstanceOf(StorageError);
  expect(area.values.has(translationKey)).toBe(true);
  expect(area.values.has(checkpointKey)).toBe(true);
});

const version3Record = {
  version: 3,
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  translatedBy: { provider: 'opencode-go', model: 'm1' },
  paragraphs: [{ id: '202:0', text: '旧訳' }],
  sourceFingerprint: 'a1b2c3d4e5f60718',
  updatedAtMs: 1,
};

const version4Record = {
  version: 4,
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  translatedBy: { provider: 'opencode-go', model: 'm1' },
  episodeTitle: '旧題',
  paragraphs: [
    { id: '202:0', text: '本文一' },
    { id: '202:12', text: '本文十二' },
    { id: '202:custom', text: '未知一' },
    { id: 'other:0', text: '未知二' },
    { id: '202:preface:0', text: '前書き訳' },
  ],
  sourceFingerprint: 'a1b2c3d4e5f60718',
  updatedAtMs: 1,
};

// FR-CACHE-02, TR-26: a valid version 3 translation migrates on read to version 5 with an empty title and body IDs.
test('TestEpisodeStoreRead_Version3Translation_Read_MigratedWithEmptyTitle', async () => {
  const key = 'translation:kakuyomu:101:202';
  const area = memoryArea({ [key]: version3Record });
  const migrated = await createEpisodeStore(area).readTranslation(key);
  expect(migrated).toEqual({
    ...version3Record,
    version: 5,
    episodeTitle: '',
    paragraphs: [{ id: '202:body:0', text: '旧訳' }],
  });
  expect(area.values.get(key)).toEqual(version3Record);
});

// FR-CACHE-01, FR-CACHE-02, TR-26, TR-72: a valid version 3 checkpoint migrates on read to version 5 with an empty title and body IDs.
test('TestEpisodeStoreRead_Version3Checkpoint_Read_MigratedWithEmptyTitle', async () => {
  const key = 'checkpoint:kakuyomu:101:202';
  const area = memoryArea({ [key]: version3Record });
  const migrated = await createEpisodeStore(area).readCheckpoint(key);
  expect(migrated).toEqual({
    ...version3Record,
    version: 5,
    episodeTitle: '',
    paragraphs: [{ id: '202:body:0', text: '旧訳' }],
  });
  expect(area.values.get(key)).toEqual(version3Record);
});

// FR-CACHE-02, TR-26: a version 4 translation migrates to version 5 rewriting only recognized body IDs and preserving fields.
test('TestEpisodeStoreRead_Version4Translation_Read_MigratedBodyIDsOnly', async () => {
  const key = 'translation:kakuyomu:101:202';
  const area = memoryArea({ [key]: version4Record });
  const migrated = await createEpisodeStore(area).readTranslation(key);
  expect(migrated).toEqual({
    version: 5,
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
    translatedBy: version4Record.translatedBy,
    episodeTitle: '旧題',
    paragraphs: [
      { id: '202:body:0', text: '本文一' },
      { id: '202:body:12', text: '本文十二' },
      { id: '202:custom', text: '未知一' },
      { id: 'other:0', text: '未知二' },
      { id: '202:preface:0', text: '前書き訳' },
    ],
    sourceFingerprint: 'a1b2c3d4e5f60718',
    updatedAtMs: 1,
  });
  expect(area.values.get(key)).toEqual(version4Record);
});

// FR-CACHE-01, TR-26: a version 4 checkpoint migrates in memory to version 5 and stays unre-written.
test('TestEpisodeStoreRead_Version4Checkpoint_Read_MigratedBodyIDsOnly', async () => {
  const key = 'checkpoint:kakuyomu:101:202';
  const area = memoryArea({ [key]: version4Record });
  const migrated = await createEpisodeStore(area).readCheckpoint(key);
  expect(migrated?.version).toBe(5);
  expect(migrated?.episodeTitle).toBe('旧題');
  expect(migrated?.paragraphs[0]).toEqual({ id: '202:body:0', text: '本文一' });
  expect(area.values.get(key)).toEqual(version4Record);
});

// FR-STOR-01, TR-23, TR-26: a malformed version 3 record is corrupt and stays stored.
test('TestEpisodeStoreRead_MalformedVersion3_Read_ThrowsCorrupt', async () => {
  const key = 'translation:kakuyomu:101:202';
  const malformed = { ...version3Record, paragraphs: 'broken' };
  const area = memoryArea({ [key]: malformed });
  const failure: unknown = await createEpisodeStore(area)
    .readTranslation(key)
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).detail).toContain('paragraphs: invalid_type');
  expect(area.values.get(key)).toEqual(malformed);
});

// FR-STOR-01, TR-23, TR-26: a version 4 record without a title is corrupt.
test('TestEpisodeStoreRead_Version4WithoutTitle_Read_ThrowsCorrupt', async () => {
  const key = 'translation:kakuyomu:101:202';
  const missingTitle: Record<string, unknown> = { ...version4Record };
  delete missingTitle.episodeTitle;
  const area = memoryArea({ [key]: missingTitle });
  const failure: unknown = await createEpisodeStore(area)
    .readTranslation(key)
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).message).not.toContain('旧訳');
  expect((failure as StorageError).detail).toContain('episodeTitle: invalid_type');
});

// FR-CACHE-01, TR-26: deleting a checkpoint leaves the translation.
test('TestEpisodeStoreDeleteCheckpoint_Key_Removed_OnlyThatKey', async () => {
  const checkpoint = episodeRecordKey({
    kind: 'checkpoint',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  const translation = episodeRecordKey({
    kind: 'translation',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  const area = memoryArea({ [checkpoint]: storedTranslation, [translation]: storedTranslation });
  await createEpisodeStore(area).deleteCheckpoint(checkpoint);
  expect(area.values.has(checkpoint)).toBe(false);
  expect(area.values.has(translation)).toBe(true);
});

// FR-CACHE-03, TR-26, TR-47: clear removes every episode key and keeps the rest.
test('TestEpisodeStoreClear_EpisodeKeys_Removed_KeepsOthers', async () => {
  const area = memoryArea({
    'translation:kakuyomu:101:202': storedTranslation,
    'checkpoint:kakuyomu:101:202': storedTranslation,
    'catalog:kakuyomu:101': { version: 1 },
    settings: { version: 2 },
  });
  await createEpisodeStore(area).clear();
  expect([...area.values.keys()]).toEqual(['catalog:kakuyomu:101', 'settings']);
});

// FR-CACHE-03, TR-47, TR-84: an explicit clear removes corrupt episode records and keeps the rest.
test('TestEpisodeStoreClear_CorruptEpisodeKeys_Removed_KeepsOthers', async () => {
  const area = memoryArea({
    'translation:kakuyomu:101:202': { version: 2 },
    'checkpoint:kakuyomu:101:202': { version: 2 },
    'catalog:kakuyomu:101': { version: 1 },
    settings: { version: 2 },
  });
  await createEpisodeStore(area).clear();
  expect([...area.values.keys()]).toEqual(['catalog:kakuyomu:101', 'settings']);
});

// FR-CACHE-03, TR-47: a range clear removes only the records older than the cutoff, both kinds.
test('TestEpisodeStoreClear_CutoffGiven_Cleared_OlderRecordsOnly', async () => {
  const area = memoryArea({
    'translation:kakuyomu:101:202': { ...storedTranslation, updatedAtMs: 100 },
    'checkpoint:kakuyomu:101:203': { ...storedTranslation, updatedAtMs: 100 },
    'translation:kakuyomu:101:204': { ...storedTranslation, updatedAtMs: 300 },
    'checkpoint:kakuyomu:101:205': { ...storedTranslation, updatedAtMs: 300 },
    'translation:kakuyomu:101:206': { version: 3 },
    'translation:kakuyomu:101:207': { version: 3, updatedAtMs: 100 },
    'translation:kakuyomu:101:208': { version: 3, updatedAtMs: 300 },
    'translation:kakuyomu:101:209': { ...storedTranslation, updatedAtMs: -1 },
    'checkpoint:kakuyomu:101:210': { version: 3, updatedAtMs: 100 },
    'catalog:kakuyomu:101': { version: 1 },
  });
  await createEpisodeStore(area).clear(200);
  expect([...area.values.keys()].sort()).toEqual([
    'catalog:kakuyomu:101',
    'checkpoint:kakuyomu:101:205',
    'translation:kakuyomu:101:204',
    'translation:kakuyomu:101:206',
    'translation:kakuyomu:101:208',
    'translation:kakuyomu:101:209',
  ]);
});

// TR-44: a storage rejection propagates from the store.
test('TestEpisodeStoreWriteTranslation_AreaRejects_Write_Propagates', async () => {
  const failure = new StorageError(
    'unavailable',
    'translation:kakuyomu:101:202',
    'storage operation failed',
  );
  const area: StorageArea = {
    get: () => Promise.resolve({}),
    set: () => Promise.reject(failure),
    remove: () => Promise.resolve(),
    keys: () => Promise.resolve([]),
    getBytesInUse: () => Promise.resolve(0),
    quotaBytes: () => 0,
  };
  await expect(createEpisodeStore(area).writeTranslation(storedTranslation)).rejects.toBe(failure);
});

// FR-STOR-02, TR-44: a quota write failure keeps the earlier stored translation readable.
test('TestEpisodeStoreWriteTranslation_QuotaRejected_Read_KeepsEarlierTranslation', async () => {
  const key = 'translation:kakuyomu:101:202';
  const area = memoryArea({ [key]: storedTranslation });
  const originalSet = area.set.bind(area);
  area.set = (items) => {
    if (key in items) {
      return Promise.reject(new StorageError('quota', key, 'storage quota exceeded'));
    }
    return originalSet(items);
  };
  await expect(
    createEpisodeStore(area).writeTranslation({ ...storedTranslation, paragraphs: [] }),
  ).rejects.toMatchObject({ code: 'quota', recordKey: key });
  await expect(createEpisodeStore(area).readTranslation(key)).resolves.toEqual(storedTranslation);
});
