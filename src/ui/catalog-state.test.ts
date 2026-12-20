import { expect, test } from 'vitest';
import type { Catalog } from '@/domain/catalog';
import type { SiteId } from '@/domain/site';
import {
  addedTerm,
  anchorCatalog,
  catalogAnchor,
  catalogFileName,
  editedNote,
  editedStyle,
  editedTerm,
  inheritsDefaultStyle,
  isCatalogValid,
  moved,
  movedTerm,
  newCatalog,
  removedTerm,
  renamedCatalog,
  saveAction,
} from './catalog-state';

/** A catalog with two terms and one note. */
function catalog(): Catalog {
  return {
    version: 3,
    site: 'kakuyomu',
    workId: '101',
    name: '作品',
    style: null,
    terms: [
      ['勇者', '勇者'],
      ['魔王', '魔王'],
    ],
    notes: '一人称',
    updatedAtMs: 1,
  };
}

// FR-CAT-01: a new catalog is named for one work and holds nothing yet.
test('TestNewCatalog_Work_Read_EmptyCatalog', () => {
  expect(newCatalog('kakuyomu', '101', '作品', 5)).toEqual({
    version: 3,
    site: 'kakuyomu',
    workId: '101',
    name: '作品',
    style: null,
    terms: [],
    notes: null,
    updatedAtMs: 5,
  });
});

// TR-25: a rename touches the record's time.
test('TestRenamedCatalog_Name_Read_Renamed', () => {
  expect(renamedCatalog(catalog(), '新名', 9)).toMatchObject({ name: '新名', updatedAtMs: 9 });
});

const styleCases: Array<[string, string | null, string, string | null]> = [
  ['Set', null, '簡潔', '簡潔'],
  ['Replaced', '簡潔', '雅致', '雅致'],
  ['Blank', '簡潔', '', null],
  ['Whitespace', '簡潔', '  ', null],
];

// FR-CAT-03: the style is one text - a set replaces it, and a blank clears it.
test.each(styleCases)('TestEditedStyle_%s_Read_KeepsOneStyle', (_case, before, text, expected) => {
  const next = editedStyle({ ...catalog(), style: before }, text, 9);
  expect(next.style).toBe(expected);
  expect(next.updatedAtMs).toBe(9);
});

const inheritCases: Array<[string, string | null, boolean]> = [
  ['Null', null, true],
  ['Empty', '', true],
  ['Whitespace', '  ', true],
  ['Text', '冷靜', false],
];

// FR-CAT-06: an empty catalog style inherits the default.
test.each(inheritCases)(
  'TestInheritsDefaultStyle_%s_Checked_InheritsOnlyWhenBlank',
  (_case, style, expected) => {
    expect(inheritsDefaultStyle(style)).toBe(expected);
  },
);

// FR-CAT-02: a term is appended.
test('TestAddedTerm_Term_Read_Appended', () => {
  const next = addedTerm(catalog(), ['姫', '公主'], 9);
  expect(next.terms).toHaveLength(3);
  expect(next.terms[2]).toEqual(['姫', '公主']);
  expect(next.updatedAtMs).toBe(9);
});

// FR-CAT-02: a term is removed by its index.
test('TestRemovedTerm_Index_Read_Removed', () => {
  const next = removedTerm(catalog(), 0, 9);
  expect(next.terms.map((term) => term[0])).toEqual(['魔王']);
  expect(next.updatedAtMs).toBe(9);
});

// FR-CAT-02: a term is rewritten at its index.
test('TestEditedTerm_Index_Read_Rewritten', () => {
  const next = editedTerm(catalog(), 0, ['英雄', '英雄'], 9);
  expect(next.terms[0]).toEqual(['英雄', '英雄']);
  expect(next.terms[1]).toEqual(['魔王', '魔王']);
  expect(next.updatedAtMs).toBe(9);
});

const noteCases: Array<[string, string | null, string, string | null]> = [
  ['Set', null, '丁寧語', '丁寧語'],
  ['Replaced', '一人称', '三人称', '三人称'],
  ['Blank', '一人称', '', null],
  ['Whitespace', '一人称', '  ', null],
];

// FR-CAT-03: the notes are one text - a set replaces it, and a blank clears it.
test.each(noteCases)('TestEditedNote_%s_Read_KeepsOneText', (_case, before, text, expected) => {
  const next = editedNote({ ...catalog(), notes: before }, text, 9);
  expect(next.notes).toBe(expected);
  expect(next.updatedAtMs).toBe(9);
});

// FR-CAT-05: a move swaps neighbours and does nothing at an end or out of range.
test('TestMoved_Index_Checked_SwappedOrUnchanged', () => {
  const items = ['a', 'b', 'c'];
  expect(moved(items, 0, 1)).toEqual(['b', 'a', 'c']);
  expect(moved(items, 0, -1)).toEqual(items);
  expect(moved(items, 2, 1)).toEqual(items);
  expect(moved(items, 9, -1)).toEqual(items);
});

// FR-CAT-05: terms are reordered in their stored order.
test('TestMovedTerm_Term_Read_Reordered', () => {
  const next = movedTerm(catalog(), 1, -1, 9);
  expect(next.terms.map((term) => term[0])).toEqual(['魔王', '勇者']);
  expect(next.updatedAtMs).toBe(9);
});

// FR-CAT-01, FR-CAT-02: a catalog needs a name and both sides of every term.
test('TestIsCatalogValid_Catalog_Checked_Valid', () => {
  expect(isCatalogValid(catalog())).toBe(true);
  expect(isCatalogValid({ ...catalog(), name: ' ' })).toBe(false);
  expect(isCatalogValid({ ...catalog(), style: '' })).toBe(false);
  expect(isCatalogValid({ ...catalog(), notes: '' })).toBe(false);
  expect(isCatalogValid({ ...catalog(), terms: [['勇者', '']] })).toBe(false);
});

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
test('TestAnchorCatalog_Hash_Read_SiteAndWorkID', () => {
  expect(anchorCatalog('#catalog/kakuyomu/101')).toEqual({ site: 'kakuyomu', workId: '101' });
  expect(anchorCatalog('#catalog/narou/n1234ab')).toEqual({ site: 'narou', workId: 'n1234ab' });
  expect(anchorCatalog('#catalog/101')).toBeNull();
  expect(anchorCatalog('#catalog/unknown/101')).toBeNull();
  expect(anchorCatalog('#catalog/kakuyomu/')).toBeNull();
  expect(anchorCatalog('#catalog/kakuyomu/101/extra')).toBeNull();
  expect(anchorCatalog('#catalog/kakuyomu/%')).toBeNull();
  expect(anchorCatalog('#catalog/kakuyomu/n%3A1')).toBeNull();
  expect(anchorCatalog('#catalog')).toBeNull();
  expect(anchorCatalog('')).toBeNull();
});

// TR-31: the anchor the popup opens round-trips through the parser.
test('TestCatalogAnchor_SiteAndWorkID_Built_Hash', () => {
  expect(catalogAnchor('kakuyomu', '101')).toBe('#catalog/kakuyomu/101');
  expect(anchorCatalog(catalogAnchor('kakuyomu', '101'))).toEqual({
    site: 'kakuyomu',
    workId: '101',
  });
  expect(anchorCatalog(catalogAnchor('narou', 'n1234ab'))).toEqual({
    site: 'narou',
    workId: 'n1234ab',
  });
});
