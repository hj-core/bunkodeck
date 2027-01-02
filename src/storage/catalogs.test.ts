import { expect, test } from 'vitest';
import { type Catalog, catalogRecordKey } from '@/domain/catalog';
import { StorageError } from '@/domain/failure';
import { createCatalogStore } from './catalogs';
import { memoryArea } from './memory-area.fixture';

const catalog: Catalog = {
  version: 3,
  site: 'kakuyomu',
  workId: '101',
  name: 'テスト作品',
  style: null,
  terms: [['魔導', '魔法']],
  notes: null,
  updatedAtMs: 1,
};

// TR-25, TR-81: a catalog round-trips under its site and work key.
test('TestCatalogStoreWrite_Catalog_Written_ReadBack', async () => {
  const area = memoryArea();
  const store = createCatalogStore(area);
  await store.write(catalog);
  expect(area.values.get(catalogRecordKey('kakuyomu', '101'))).toEqual(catalog);
  await expect(store.read('kakuyomu', '101')).resolves.toEqual(catalog);
  const narou: Catalog = { ...catalog, site: 'narou' };
  await store.write(narou);
  expect(area.values.get(catalogRecordKey('narou', '101'))).toEqual(narou);
  await expect(store.read('narou', '101')).resolves.toEqual(narou);
  await expect(store.read('kakuyomu', '101')).resolves.toEqual(catalog);
});

// TR-25, TR-81: an absent catalog reads as null.
test('TestCatalogStoreRead_AbsentKey_Read_Null', async () => {
  await expect(createCatalogStore(memoryArea()).read('kakuyomu', '101')).resolves.toBeNull();
});

// TR-25, TR-69, TR-81: one work ID on 2 sites is 2 records, and the list returns only catalog records.
test('TestCatalogStoreList_MixedKeys_Listed_OnlyCatalogs', async () => {
  const area = memoryArea({
    'catalog:kakuyomu:101': catalog,
    'catalog:narou:101': { ...catalog, site: 'narou' },
    'catalog:kakuyomu:102': { ...catalog, workId: '102' },
    'translation:101:202': { version: 2 },
    settings: { version: 2 },
  });
  const catalogs = await createCatalogStore(area).list();
  expect(catalogs.map((entry) => `${entry.site}:${entry.workId}`)).toEqual([
    'kakuyomu:101',
    'narou:101',
    'kakuyomu:102',
  ]);
  expect(area.reads).toEqual([
    ['catalog:kakuyomu:101', 'catalog:narou:101', 'catalog:kakuyomu:102'],
  ]);
});

// TR-25, TR-69: an empty catalog list reads as an empty list.
test('TestCatalogStoreList_NoCatalogKeys_Read_Empty', async () => {
  const area = memoryArea({ settings: { version: 2 } });
  await expect(createCatalogStore(area).list()).resolves.toEqual([]);
});

// FR-STOR-01, FR-STOR-07, TR-25, TR-69: a corrupt or mismatched record is skipped by the list, not fatal.
test('TestCatalogStoreList_CorruptRecord_Listed_ReadableOnly', async () => {
  const area = memoryArea({
    'catalog:kakuyomu:101': catalog,
    'catalog:kakuyomu:102': { version: 2, name: '作品' },
    'catalog:kakuyomu:103': { ...catalog, workId: '104' },
    'catalog:narou:101': { ...catalog, site: 'kakuyomu' },
  });
  const catalogs = await createCatalogStore(area).list();
  expect(catalogs.map((entry) => entry.workId)).toEqual(['101']);
});

// TR-46, TR-84: a record stored under another work's key is corrupt, not adopted.
test('TestCatalogStoreRead_MismatchedWorkID_Read_ThrowsCorrupt', async () => {
  const area = memoryArea({ 'catalog:kakuyomu:101': { ...catalog, workId: '102' } });
  const failure: unknown = await createCatalogStore(area)
    .read('kakuyomu', '101')
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).recordKey).toBe('catalog:kakuyomu:101');
  expect((failure as StorageError).detail).toContain('workId: invalid_literal');
});

// TR-46, TR-84: a record stored under another site's key is corrupt, not adopted.
test('TestCatalogStoreRead_MismatchedSite_Read_ThrowsCorrupt', async () => {
  const area = memoryArea({ 'catalog:kakuyomu:101': { ...catalog, site: 'narou' } });
  const failure: unknown = await createCatalogStore(area)
    .read('kakuyomu', '101')
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).detail).toContain('site: invalid_literal');
});

// TR-25, TR-81: deleting a catalog leaves the other records.
test('TestCatalogStoreDelete_Key_Removed_OnlyThatKey', async () => {
  const area = memoryArea({
    'catalog:kakuyomu:101': catalog,
    'catalog:narou:101': { ...catalog, site: 'narou' },
    settings: {},
  });
  await createCatalogStore(area).delete('kakuyomu', '101');
  expect([...area.values.keys()]).toEqual(['catalog:narou:101', 'settings']);
});

// FR-STOR-04, TR-121, TR-70, TR-81: a valid catalog returns unchanged, with no issues.
test('TestCatalogStoreReadForRepair_ValidCatalog_Read_Returned', async () => {
  const area = memoryArea({ 'catalog:kakuyomu:101': catalog });
  await expect(createCatalogStore(area).readForRepair('kakuyomu', '101')).resolves.toEqual({
    catalog,
    issues: [],
  });
});

// TR-121, TR-81: an absent record reads as null.
test('TestCatalogStoreReadForRepair_AbsentKey_Read_Null', async () => {
  await expect(
    createCatalogStore(memoryArea()).readForRepair('kakuyomu', '101'),
  ).resolves.toBeNull();
});

// TR-121, TR-70: a metadata-only repair saves the clock fallback, not epoch 0.
test('TestCatalogStoreReadForRepair_InvalidTime_Saved_KeepsClock', async () => {
  const area = memoryArea({ 'catalog:kakuyomu:101': { ...catalog, updatedAtMs: -1 } });
  const store = createCatalogStore(area, () => 1234);
  const repair = await store.readForRepair('kakuyomu', '101');
  expect(repair?.catalog.updatedAtMs).toBe(1234);
  if (repair === null) {
    throw new Error('expected a repair draft');
  }
  await store.write(repair.catalog);
  await expect(store.read('kakuyomu', '101')).resolves.toMatchObject({ updatedAtMs: 1234 });
});

// FR-STOR-05, TR-52, TR-81: the raw read returns an unreadable record unchanged, and undefined when absent.
test('TestCatalogStoreReadRaw_CorruptRecord_Read_RawValue', async () => {
  const corrupt = { version: 2, name: '作品' };
  const store = createCatalogStore(memoryArea({ 'catalog:kakuyomu:101': corrupt }));
  await expect(store.readRaw('kakuyomu', '101')).resolves.toEqual(corrupt);
  await expect(store.read('kakuyomu', '101')).rejects.toBeInstanceOf(StorageError);
  await expect(store.readRaw('kakuyomu', '102')).resolves.toBeUndefined();
});

// FR-STOR-04, TR-121, TR-70: a wrong-typed scalar is kept as text and marked.
test('TestCatalogStoreReadForRepair_NumberNote_Read_Marked', async () => {
  const area = memoryArea({ 'catalog:kakuyomu:101': { ...catalog, notes: 42 } });
  const repair = await createCatalogStore(area).readForRepair('kakuyomu', '101');
  expect(repair?.catalog.notes).toBe('42');
  expect(repair?.issues).toEqual(['notes: invalid_type']);
});

// FR-STOR-04, TR-121, TR-70: a term pair with the right shape but wrong types is kept and marked.
test('TestCatalogStoreReadForRepair_WrongTypedTerm_Read_Marked', async () => {
  const area = memoryArea({
    'catalog:kakuyomu:101': { ...catalog, terms: [[42, null]] },
  });
  const repair = await createCatalogStore(area).readForRepair('kakuyomu', '101');
  expect(repair?.catalog.terms).toEqual([['42', '']]);
  expect(repair?.issues).toEqual(['terms.0.0: invalid_type', 'terms.0.1: invalid_type']);
});

// FR-STOR-04, TR-121, TR-70: every pair stays in order, and only the invalid one is marked.
test('TestCatalogStoreReadForRepair_MixedTerms_Read_OrderKeptOnlyInvalidMarked', async () => {
  const area = memoryArea({
    'catalog:kakuyomu:101': {
      ...catalog,
      terms: [
        ['s1', 't1'],
        ['s2', 1],
        ['s3', 't3'],
      ],
    },
  });
  const repair = await createCatalogStore(area).readForRepair('kakuyomu', '101');
  expect(repair?.catalog.terms).toEqual([
    ['s1', 't1'],
    ['s2', '1'],
    ['s3', 't3'],
  ]);
  expect(repair?.issues).toEqual(['terms.1.1: invalid_type']);
});

// TR-121, TR-70: an unknown key is stripped, not a failure.
test('TestCatalogStoreReadForRepair_ExtraKey_Read_Stripped', async () => {
  const area = memoryArea({ 'catalog:kakuyomu:101': { ...catalog, extra: true } });
  await expect(createCatalogStore(area).readForRepair('kakuyomu', '101')).resolves.toEqual({
    catalog,
    issues: [],
  });
});

// FR-STOR-04, TR-121, TR-70: an empty name is kept and marked, not refused.
test('TestCatalogStoreReadForRepair_EmptyName_Read_Marked', async () => {
  const area = memoryArea({ 'catalog:kakuyomu:101': { ...catalog, name: '' } });
  const repair = await createCatalogStore(area).readForRepair('kakuyomu', '101');
  expect(repair?.catalog.name).toBe('');
  expect(repair?.issues).toEqual(['name: blank']);
});

// FR-STOR-04, TR-121, TR-70: an empty note is kept and marked, not refused.
test('TestCatalogStoreReadForRepair_EmptyNote_Read_Marked', async () => {
  const area = memoryArea({ 'catalog:kakuyomu:101': { ...catalog, notes: '' } });
  const repair = await createCatalogStore(area).readForRepair('kakuyomu', '101');
  expect(repair?.catalog.notes).toBe('');
  expect(repair?.issues).toEqual(['notes: blank']);
});

const whitespaceRepairs: Array<[string, Partial<Catalog>, string[]]> = [
  ['Name', { name: '   ' }, ['name: blank']],
  ['Style', { style: '   ' }, ['style: blank']],
  ['Notes', { notes: '   ' }, ['notes: blank']],
  ['TermSource', { terms: [['   ', 'b']] }, ['terms.0.0: blank']],
  ['TermTarget', { terms: [['a', '   ']] }, ['terms.0.1: blank']],
];

// FR-STOR-04, TR-121, TR-70: every whitespace-only text slot is corrupt to read and kept with a mark by repair.
test.each(whitespaceRepairs)(
  'TestCatalogStoreReadForRepair_%sWhitespace_Read_Marked',
  async (_case, fields, issues) => {
    const area = memoryArea({ 'catalog:kakuyomu:101': { ...catalog, ...fields } });
    const store = createCatalogStore(area);
    await expect(store.read('kakuyomu', '101')).rejects.toMatchObject({
      code: 'corrupt',
      failure: { detail: issues.join('; ') },
    });
    const repair = await store.readForRepair('kakuyomu', '101');
    expect(repair?.catalog).toMatchObject(fields);
    expect(repair?.issues).toEqual(issues);
  },
);

// TR-121, TR-70: a null note stays null while another field is repaired.
test('TestCatalogStoreReadForRepair_NullNote_Read_Kept', async () => {
  const area = memoryArea({ 'catalog:kakuyomu:101': { ...catalog, terms: [['a', 1]] } });
  const repair = await createCatalogStore(area).readForRepair('kakuyomu', '101');
  expect(repair?.catalog.notes).toBeNull();
  expect(repair?.issues).toEqual(['terms.0.1: invalid_type']);
});

const unreadable: Array<[string, string, unknown]> = [
  ['NotAnObject', '101', 'oops'],
  ['WrongVersion', '101', { ...catalog, version: 2 }],
  ['MismatchedWorkID', '101', { ...catalog, workId: '102' }],
  ['MismatchedSite', '101', { ...catalog, site: 'narou' }],
  ['MalformedWorkID', 'a:b', { ...catalog, workId: 'a:b' }],
  ['TermsNotAList', '101', { ...catalog, terms: 'x' }],
  ['NotesIsAList', '101', { ...catalog, notes: ['x'] }],
  ['TermMissingTarget', '101', { ...catalog, terms: [['a']] }],
  ['TermNotAList', '101', { ...catalog, terms: ['a'] }],
  ['ContainerTermField', '101', { ...catalog, terms: [['a', {}]] }],
  ['NoteIsAnObject', '101', { ...catalog, notes: { text: 'x' } }],
  ['NameIsAnObject', '101', { ...catalog, name: {} }],
  ['StyleIsAList', '101', { ...catalog, style: ['x'] }],
];

// FR-STOR-06, TR-121, TR-70: a record that cannot be shown in the editor is not trustworthy.
test.each(unreadable)(
  'TestCatalogStoreReadForRepair_%s_Read_Null',
  async (_case, workId, value) => {
    const area = memoryArea({ [catalogRecordKey('kakuyomu', workId)]: value });
    await expect(createCatalogStore(area).readForRepair('kakuyomu', workId)).resolves.toBeNull();
  },
);

// FR-STOR-01, FR-STOR-07, TR-23, TR-35, TR-44, TR-84: a corrupt catalog is a corrupt error.
test('TestCatalogStoreRead_CorruptValue_Read_ThrowsCorrupt', async () => {
  const area = memoryArea({
    'catalog:kakuyomu:101': { version: 3, site: 'kakuyomu', name: '作品' },
  });
  const failure: unknown = await createCatalogStore(area)
    .read('kakuyomu', '101')
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).recordKey).toBe(catalogRecordKey('kakuyomu', '101'));
  expect((failure as StorageError).detail).toContain('workId: invalid_type');
});

// FR-STOR-01, TR-23, TR-84: a version 2 catalog was never released and has no migration.
test('TestCatalogStoreRead_Version2_Read_ThrowsCorrupt', async () => {
  const area = memoryArea({ 'catalog:kakuyomu:101': { ...catalog, version: 2 } });
  const failure: unknown = await createCatalogStore(area)
    .read('kakuyomu', '101')
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(StorageError);
  expect((failure as StorageError).code).toBe('corrupt');
  expect((failure as StorageError).detail).toContain('version: invalid_value');
  expect(area.values.has('catalog:kakuyomu:101')).toBe(true);
});
