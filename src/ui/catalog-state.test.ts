import { expect, test } from 'vitest';
import type { Catalog } from '@/domain/catalog';
import type { SiteId } from '@/domain/site';
import type { WorkerReply } from '@/messaging/protocol';
import {
  canReadCatalogFile,
  catalogAnchor,
  catalogFileName,
  isReplacementReply,
  MAX_CATALOG_FILE_BYTES,
  parseCatalogAnchor,
  repairDetail,
  saveControlCopy,
} from './catalog-state';

const actionCases: Array<[string, boolean, string]> = [
  ['NewOrEdit', false, 'save'],
  ['ImportOverwrite', true, 'replace'],
];

// FR-CAT-08: the save control replaces only when an import overwrites a stored catalog.
test.each(actionCases)(
  'TestSaveControlCopy_%s_Read_SaveOrReplace',
  (_case, replacesStoredCatalog, expected) => {
    expect(saveControlCopy(replacesStoredCatalog)).toBe(expected);
  },
);

const catalog: Catalog = {
  version: 3,
  site: 'kakuyomu',
  workId: '101',
  name: '作品',
  style: null,
  terms: [],
  notes: null,
  updatedAtMs: 1,
};

const replacementCases: Array<[string, WorkerReply, boolean]> = [
  ['StoredCatalog', { type: 'catalog', catalog }, true],
  ['NoStoredCatalog', { type: 'catalog', catalog: null }, false],
  [
    'StorageFailure',
    {
      type: 'failure',
      failure: {
        concept: 'catalog',
        subject: { site: 'kakuyomu', workId: '101' },
        cause: { source: 'storage', code: 'corrupt', recordKey: 'x', detail: null },
      },
    },
    true,
  ],
];

// FR-CAT-08: a failure reply may concern a stored record, so it offers replace.
test.each(replacementCases)('TestIsReplacementReply_%s_Read_Replaces', (_case, reply, expected) => {
  expect(isReplacementReply(reply)).toBe(expected);
});

const fileNameCases: Array<[string, SiteId, string, boolean, string]> = [
  ['Plain', 'kakuyomu', '101', false, 'catalog-kakuyomu-101.json'],
  ['RescueCopy', 'narou', 'n1234ab', true, 'catalog-narou-n1234ab-raw.json'],
  ['Unsafe', 'kakuyomu', 'a/b c', false, 'catalog-kakuyomu-a_b_c.json'],
];

// TR-52: the file name keeps the site and work ID, makes it safe, and marks the rescue copy.
test.each(fileNameCases)(
  'TestCatalogFileName_%s_Read_Named',
  (_case, site, workId, isRescueCopy, expected) => {
    expect(catalogFileName(site, workId, isRescueCopy)).toBe(expected);
  },
);

// TR-52: a long work ID is capped, keeping the extension and the rescue suffix.
test('TestCatalogFileName_LongWorkID_Read_Capped', () => {
  const name = catalogFileName('kakuyomu', 'a'.repeat(150), true);
  expect(name.endsWith('-raw.json')).toBe(true);
  expect(name.length).toBeLessThanOrEqual(120);
});

// TR-49: the catalog anchor yields a known site and work ID, and nothing for a malformed one.
test('TestParseCatalogAnchor_Hash_Read_SiteAndWorkID', () => {
  expect(parseCatalogAnchor('#catalog/kakuyomu/101')).toEqual({ site: 'kakuyomu', workId: '101' });
  expect(parseCatalogAnchor('#catalog/narou/n1234ab')).toEqual({
    site: 'narou',
    workId: 'n1234ab',
  });
  expect(parseCatalogAnchor('#catalog/101')).toBeNull();
  expect(parseCatalogAnchor('#catalog/unknown/101')).toBeNull();
  expect(parseCatalogAnchor('#catalog/kakuyomu/')).toBeNull();
  expect(parseCatalogAnchor('#catalog/kakuyomu/101/extra')).toBeNull();
  expect(parseCatalogAnchor('#catalog/kakuyomu/%')).toBeNull();
  expect(parseCatalogAnchor('#catalog/kakuyomu/n%3A1')).toBeNull();
  expect(parseCatalogAnchor('#catalog')).toBeNull();
  expect(parseCatalogAnchor('')).toBeNull();
});

// TR-31: the anchor the popup opens round-trips through the parser.
test('TestCatalogAnchor_SiteAndWorkID_Built_Hash', () => {
  expect(catalogAnchor('kakuyomu', '101')).toBe('#catalog/kakuyomu/101');
  expect(parseCatalogAnchor(catalogAnchor('kakuyomu', '101'))).toEqual({
    site: 'kakuyomu',
    workId: '101',
  });
  expect(parseCatalogAnchor(catalogAnchor('narou', 'n1234ab'))).toEqual({
    site: 'narou',
    workId: 'n1234ab',
  });
});

// TR-46: a marked repair joins its issue paths.
test('TestRepairDetail_Issues_Read_Joined', () => {
  expect(
    repairDetail(['name: too_small', 'style: invalid_type'], {
      source: 'storage',
      code: 'corrupt',
      recordKey: 'catalog:kakuyomu:101',
      detail: 'ignored',
    }),
  ).toBe('name: too_small; style: invalid_type');
});

// TR-46: an unmarked repair reads the original failure detail.
test('TestRepairDetail_NoIssues_Read_FailureDetail', () => {
  expect(
    repairDetail([], {
      source: 'storage',
      code: 'corrupt',
      recordKey: 'catalog:kakuyomu:101',
      detail: 'updatedAtMs: too_small',
    }),
  ).toBe('updatedAtMs: too_small');
});

// TR-46: an unmarked repair without a detail reads the code, never an empty detail.
test('TestRepairDetail_NoIssuesAndNoDetail_Read_Code', () => {
  expect(
    repairDetail([], {
      source: 'storage',
      code: 'corrupt',
      recordKey: 'catalog:kakuyomu:101',
      detail: null,
    }),
  ).toBe('corrupt');
});

// TR-51: a file at the limit is read and one byte more is not.
test('TestCanReadCatalogFile_Size_Checked_Limit', () => {
  expect(canReadCatalogFile(0)).toBe(true);
  expect(canReadCatalogFile(MAX_CATALOG_FILE_BYTES)).toBe(true);
  expect(canReadCatalogFile(MAX_CATALOG_FILE_BYTES + 1)).toBe(false);
});
