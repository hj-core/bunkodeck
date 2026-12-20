import { expect, test } from 'vitest';
import type { SiteId } from '@/domain/site';
import { catalogAnchor, catalogFileName, parseCatalogAnchor, saveAction } from './catalog-state';

const actionCases: Array<[string, boolean, string]> = [
  ['New', false, 'save'],
  ['Stored', true, 'replace'],
];

// FR-CAT-08: the save control replaces a stored catalog and saves a new one.
test.each(actionCases)('TestSaveAction_%s_Read_SaveOrReplace', (_case, existing, expected) => {
  expect(saveAction(existing)).toBe(expected);
});

const fileNameCases: Array<[string, SiteId, string, boolean, string]> = [
  ['Plain', 'kakuyomu', '101', false, 'catalog-kakuyomu-101.json'],
  ['Raw', 'narou', 'n1234ab', true, 'catalog-narou-n1234ab-raw.json'],
  ['Unsafe', 'kakuyomu', 'a/b c', false, 'catalog-kakuyomu-a_b_c.json'],
];

// TR-52: the file name keeps the site and work ID, makes it safe, and marks the rescue copy.
test.each(fileNameCases)(
  'TestCatalogFileName_%s_Read_Named',
  (_case, site, workId, raw, expected) => {
    expect(catalogFileName(site, workId, raw)).toBe(expected);
  },
);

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
