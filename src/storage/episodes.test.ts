import { expect, test } from 'vitest';
import { StorageError } from '@/domain/errors';
import type { StoredTranslation } from '@/domain/types';
import { episodeRecordKey } from '@/pipeline/episode-record-key';
import type { StorageArea } from './area';
import { createEpisodeStore } from './episodes';

/** An in-memory storage area with recorded reads. */
function memoryArea(initial: Record<string, unknown> = {}): StorageArea & {
  values: Map<string, unknown>;
  reads: Array<string | string[] | null>;
} {
  const values = new Map(Object.entries(initial));
  const reads: Array<string | string[] | null> = [];
  return {
    values,
    reads,
    get(keys) {
      reads.push(keys);
      const names = keys === null ? [...values.keys()] : Array.isArray(keys) ? keys : [keys];
      return Promise.resolve(
        Object.fromEntries(
          names.filter((name) => values.has(name)).map((name) => [name, values.get(name)]),
        ),
      );
    },
    set(items) {
      for (const [name, value] of Object.entries(items)) {
        values.set(name, value);
      }
      return Promise.resolve();
    },
    remove(keys) {
      for (const name of keys) {
        values.delete(name);
      }
      return Promise.resolve();
    },
    keys() {
      return Promise.resolve([...values.keys()]);
    },
  };
}

const stored: StoredTranslation = {
  version: 2,
  workId: '101',
  episodeId: '202',
  sourceFingerprint: 'a1b2c3d4e5f60718',
  paragraphs: [{ id: '202:0', text: '訳文' }],
  translatedBy: { provider: 'opencode-go', model: 'm1' },
  updatedAtMs: 1,
};

// TR-26: a translation is written under its episode key and read back.
test('TestEpisodeStoreWriteTranslation_Record_Written_ReadBack', async () => {
  const area = memoryArea();
  const store = createEpisodeStore(area);
  await store.writeTranslation(stored);
  const key = episodeRecordKey({ kind: 'translation', workId: '101', episodeId: '202' });
  expect(area.values.get(key)).toEqual(stored);
  await expect(store.readTranslation(key)).resolves.toEqual(stored);
});

// TR-26: a checkpoint is written under its episode key and read back.
test('TestEpisodeStoreWriteCheckpoint_Record_Written_ReadBack', async () => {
  const area = memoryArea();
  const store = createEpisodeStore(area);
  await store.writeCheckpoint(stored);
  const key = episodeRecordKey({ kind: 'checkpoint', workId: '101', episodeId: '202' });
  expect(area.values.get(key)).toEqual(stored);
  await expect(store.readCheckpoint(key)).resolves.toEqual(stored);
});

// TR-26: a record with an unknown source fingerprint is written and read back.
test('TestEpisodeStoreWriteTranslation_NullFingerprint_Written_ReadBack', async () => {
  const area = memoryArea();
  const store = createEpisodeStore(area);
  const record = { ...stored, sourceFingerprint: null };
  await store.writeTranslation(record);
  const key = episodeRecordKey({ kind: 'translation', workId: '101', episodeId: '202' });
  await expect(store.readTranslation(key)).resolves.toEqual(record);
});

// TR-26: an absent record reads as null.
test('TestEpisodeStoreRead_AbsentKey_Read_Null', async () => {
  const store = createEpisodeStore(memoryArea());
  await expect(store.readTranslation('translation:101:202')).resolves.toBeNull();
  await expect(store.readCheckpoint('checkpoint:101:202')).resolves.toBeNull();
});

// TR-23, TR-35: a record that fails its schema is corrupt, and the message hides its text.
test('TestEpisodeStoreRead_CorruptValue_Read_ThrowsCorrupt', async () => {
  const novelText = 'これは壊れた記録です。';
  const store = createEpisodeStore(
    memoryArea({ 'translation:101:202': { version: 2, novelText } }),
  );
  const failure: unknown = await store
    .readTranslation('translation:101:202')
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  const error = failure as StorageError;
  expect(error.code).toBe('corrupt');
  expect(error.message).toBe('corrupt stored value');
  expect(error.message).not.toContain(novelText);
});

// TR-22: the list returns only translation records.
test('TestEpisodeStoreListTranslations_MixedKeys_Listed_OnlyTranslations', async () => {
  const area = memoryArea({
    'translation:101:202': stored,
    'translation:101:203': { ...stored, episodeId: '203' },
    'checkpoint:101:202': stored,
    'catalog:101': { version: 1 },
    settings: { version: 1 },
  });
  const translations = await createEpisodeStore(area).listTranslations();
  expect(translations.map((record) => record.episodeId)).toEqual(['202', '203']);
  expect(area.reads).toEqual([['translation:101:202', 'translation:101:203']]);
});

// TR-26: deleting a checkpoint leaves the translation.
test('TestEpisodeStoreDeleteCheckpoint_Key_Removed_OnlyThatKey', async () => {
  const checkpoint = episodeRecordKey({ kind: 'checkpoint', workId: '101', episodeId: '202' });
  const translation = episodeRecordKey({ kind: 'translation', workId: '101', episodeId: '202' });
  const area = memoryArea({ [checkpoint]: stored, [translation]: stored });
  await createEpisodeStore(area).deleteCheckpoint(checkpoint);
  expect(area.values.has(checkpoint)).toBe(false);
  expect(area.values.has(translation)).toBe(true);
});

// TR-26: clear removes every episode key and keeps the rest.
test('TestEpisodeStoreClear_EpisodeKeys_Removed_KeepsOthers', async () => {
  const area = memoryArea({
    'translation:101:202': stored,
    'checkpoint:101:202': stored,
    'catalog:101': { version: 1 },
    settings: { version: 1 },
  });
  await createEpisodeStore(area).clear();
  expect([...area.values.keys()]).toEqual(['catalog:101', 'settings']);
});

// TR-44: a storage rejection propagates from the store.
test('TestEpisodeStoreWriteTranslation_AreaRejects_Write_Propagates', async () => {
  const failure = new StorageError('unavailable', 'storage operation failed');
  const area: StorageArea = {
    get: () => Promise.resolve({}),
    set: () => Promise.reject(failure),
    remove: () => Promise.resolve(),
    keys: () => Promise.resolve([]),
  };
  await expect(createEpisodeStore(area).writeTranslation(stored)).rejects.toBe(failure);
});
