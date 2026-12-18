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

// TR-25: a corrupt or mismatched record is skipped by the list, not fatal.
test('TestCatalogStoreList_CorruptRecord_Listed_ReadableOnly', async () => {
  const area = memoryArea({
    'catalog:101': catalog,
    'catalog:102': { version: 1, name: '作品' },
    'catalog:103': { ...catalog, workId: '104' },
  });
  const catalogs = await createCatalogStore(area).list();
  expect(catalogs.map((entry) => entry.workId)).toEqual(['101']);
});

// TR-46: a record stored under another work's key is corrupt, not adopted.
test('TestCatalogStoreRead_MismatchedWorkID_Read_ThrowsCorrupt', async () => {
  const area = memoryArea({ 'catalog:101': { ...catalog, workId: '102' } });
  const failure: unknown = await createCatalogStore(area)
    .read('101')
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).recordKey).toBe('catalog:101');
});

// TR-25: deleting a catalog leaves the other records.
test('TestCatalogStoreDelete_Key_Removed_OnlyThatKey', async () => {
  const area = memoryArea({ 'catalog:101': catalog, 'catalog:102': catalog, settings: {} });
  await createCatalogStore(area).delete('101');
  expect([...area.values.keys()]).toEqual(['catalog:102', 'settings']);
});

// TR-46: a valid catalog returns unchanged, with no issues.
test('TestCatalogStoreReadForRepair_ValidCatalog_Read_Returned', async () => {
  const area = memoryArea({ 'catalog:101': catalog });
  await expect(createCatalogStore(area).readForRepair('101')).resolves.toEqual({
    catalog,
    issues: [],
  });
});

// TR-46: an absent record reads as null.
test('TestCatalogStoreReadForRepair_AbsentKey_Read_Null', async () => {
  await expect(createCatalogStore(memoryArea()).readForRepair('101')).resolves.toBeNull();
});

// TR-46: a wrong-typed scalar is kept as text and marked.
test('TestCatalogStoreReadForRepair_NumberNote_Read_Marked', async () => {
  const area = memoryArea({ 'catalog:101': { ...catalog, notes: [42] } });
  const repair = await createCatalogStore(area).readForRepair('101');
  expect(repair?.catalog.notes).toEqual(['42']);
  expect(repair?.issues).toEqual(['notes.0: invalid_type']);
});

// TR-46: a term pair with the right shape but wrong types is kept and marked.
test('TestCatalogStoreReadForRepair_WrongTypedTerm_Read_Marked', async () => {
  const area = memoryArea({
    'catalog:101': { ...catalog, terms: [{ source: 42, target: null }] },
  });
  const repair = await createCatalogStore(area).readForRepair('101');
  expect(repair?.catalog.terms).toEqual([{ source: '42', target: '' }]);
  expect(repair?.issues).toEqual(['terms.0.source: invalid_type', 'terms.0.target: invalid_type']);
});

// TR-46: every pair stays in order, and only the invalid one is marked.
test('TestCatalogStoreReadForRepair_MixedTerms_Read_OrderKeptOnlyInvalidMarked', async () => {
  const area = memoryArea({
    'catalog:101': {
      ...catalog,
      terms: [
        { source: 's1', target: 't1' },
        { source: 's2', target: 1 },
        { source: 's3', target: 't3' },
      ],
    },
  });
  const repair = await createCatalogStore(area).readForRepair('101');
  expect(repair?.catalog.terms).toEqual([
    { source: 's1', target: 't1' },
    { source: 's2', target: '1' },
    { source: 's3', target: 't3' },
  ]);
  expect(repair?.issues).toEqual(['terms.1.target: invalid_type']);
});

// TR-46: an unknown key is stripped, not a failure.
test('TestCatalogStoreReadForRepair_ExtraKey_Read_Stripped', async () => {
  const area = memoryArea({ 'catalog:101': { ...catalog, extra: true } });
  await expect(createCatalogStore(area).readForRepair('101')).resolves.toEqual({
    catalog,
    issues: [],
  });
});

// TR-46: an empty name is kept and marked, not refused.
test('TestCatalogStoreReadForRepair_EmptyName_Read_Marked', async () => {
  const area = memoryArea({ 'catalog:101': { ...catalog, name: '' } });
  const repair = await createCatalogStore(area).readForRepair('101');
  expect(repair?.catalog.name).toBe('');
  expect(repair?.issues).toEqual(['name: too_small']);
});

// TR-46: a null note has no text, so it is shown empty and marked.
test('TestCatalogStoreReadForRepair_NullNote_Read_Marked', async () => {
  const area = memoryArea({ 'catalog:101': { ...catalog, notes: [null] } });
  const repair = await createCatalogStore(area).readForRepair('101');
  expect(repair?.catalog.notes).toEqual(['']);
  expect(repair?.issues).toEqual(['notes.0: invalid_type']);
});

const unreadable: Array<[string, string, unknown]> = [
  ['NotAnObject', '101', 'oops'],
  ['WrongVersion', '101', { ...catalog, version: 2 }],
  ['MismatchedWorkID', '101', { ...catalog, workId: '102' }],
  ['MalformedWorkID', 'a:b', { ...catalog, workId: 'a:b' }],
  ['TermsNotAList', '101', { ...catalog, terms: 'x' }],
  ['NotesNotAList', '101', { ...catalog, notes: 'x' }],
  ['TermMissingTarget', '101', { ...catalog, terms: [{ source: 'a' }] }],
  ['TermNotAnObject', '101', { ...catalog, terms: ['a'] }],
  ['ContainerTermField', '101', { ...catalog, terms: [{ source: {}, target: 'b' }] }],
  ['NoteIsAnObject', '101', { ...catalog, notes: [{ text: 'x' }] }],
  ['NameIsAnObject', '101', { ...catalog, name: {} }],
  ['StyleIsAList', '101', { ...catalog, style: ['x'] }],
];

// TR-46: a record that cannot be shown in the editor is not trustworthy.
test.each(unreadable)(
  'TestCatalogStoreReadForRepair_%s_Read_Null',
  async (_case, workId, value) => {
    const area = memoryArea({ [catalogRecordKey(workId)]: value });
    await expect(createCatalogStore(area).readForRepair(workId)).resolves.toBeNull();
  },
);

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
