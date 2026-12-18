import { expect, test } from 'vitest';
import { StorageError } from '@/domain/errors';
import type { Catalog } from '@/domain/types';
import { catalogRecordKey } from '@/pipeline/record-key';
import { createCatalogStore } from './catalogs';
import { memoryArea } from './memory-area.fixture';

const catalog: Catalog = {
  version: 1,
  workId: '101',
  name: 'テスト作品',
  style: null,
  terms: [{ source: '魔導', target: '魔法' }],
  notes: [],
  updatedAtMs: 1,
};

// TR-25: a catalog round-trips under its work key.
test('TestCatalogStoreWrite_Catalog_Written_ReadBack', async () => {
  const area = memoryArea();
  const store = createCatalogStore(area);
  await store.write(catalog);
  expect(area.values.get(catalogRecordKey('101'))).toEqual(catalog);
  await expect(store.read('101')).resolves.toEqual(catalog);
});

// TR-25: an absent catalog reads as null.
test('TestCatalogStoreRead_AbsentKey_Read_Null', async () => {
  await expect(createCatalogStore(memoryArea()).read('101')).resolves.toBeNull();
});

// TR-25: the list returns only catalog records.
test('TestCatalogStoreList_MixedKeys_Listed_OnlyCatalogs', async () => {
  const area = memoryArea({
    'catalog:101': catalog,
    'catalog:102': { ...catalog, workId: '102' },
    'translation:101:202': { version: 2 },
    settings: { version: 1 },
  });
  const catalogs = await createCatalogStore(area).list();
  expect(catalogs.map((entry) => entry.workId)).toEqual(['101', '102']);
  expect(area.reads).toEqual([['catalog:101', 'catalog:102']]);
});

// TR-25: deleting a catalog leaves the other records.
test('TestCatalogStoreDelete_Key_Removed_OnlyThatKey', async () => {
  const area = memoryArea({ 'catalog:101': catalog, 'catalog:102': catalog, settings: {} });
  await createCatalogStore(area).delete('101');
  expect([...area.values.keys()]).toEqual(['catalog:102', 'settings']);
});

// TR-23, TR-35: a corrupt catalog is a corrupt error with a fixed message.
test('TestCatalogStoreRead_CorruptValue_Read_ThrowsCorrupt', async () => {
  const area = memoryArea({ 'catalog:101': { version: 1, name: '作品' } });
  const failure: unknown = await createCatalogStore(area)
    .read('101')
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).recordKey).toBe(catalogRecordKey('101'));
  expect((failure as StorageError).detail).toContain('workId: invalid_type');
  expect((failure as StorageError).message).toBe('corrupt stored value');
});
