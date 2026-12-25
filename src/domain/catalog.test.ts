import { expect, test } from 'vitest';
import {
  CATALOG_RECORD_PREFIX,
  type Catalog,
  catalogRecordKey,
  effectiveStyle,
  isCatalogStyleBlank,
  isCatalogValid,
  type MoveDirection,
  newCatalog,
  withItemMoved,
  withName,
  withNotes,
  withStyle,
  withTermAdded,
  withTermMoved,
  withTermRemoved,
  withTermReplaced,
} from './catalog';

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

// FR-CAT-01, TR-25: a rename touches the record's time.
test('TestWithName_Name_Read_Renamed', () => {
  expect(withName(catalog(), '新名', 9)).toMatchObject({ name: '新名', updatedAtMs: 9 });
});

const styleCases: Array<[string, string | null, string, string | null]> = [
  ['Set', null, '簡潔', '簡潔'],
  ['Replaced', '簡潔', '雅致', '雅致'],
  ['Blank', '簡潔', '', null],
  ['Whitespace', '簡潔', '  ', null],
];

// FR-CAT-03: the style is one text - a set replaces it, and a blank clears it.
test.each(styleCases)('TestWithStyle_%s_Read_KeepsOneStyle', (_case, before, text, expected) => {
  const next = withStyle({ ...catalog(), style: before }, text, 9);
  expect(next.style).toBe(expected);
  expect(next.updatedAtMs).toBe(9);
});

const inheritCases: Array<[string, string | null, boolean]> = [
  ['Null', null, true],
  ['Empty', '', true],
  ['Whitespace', '  ', true],
  ['Text', '冷靜', false],
];

// FR-CAT-09: an empty catalog style inherits the default.
test.each(inheritCases)(
  'TestIsCatalogStyleBlank_%s_Checked_InheritsOnlyWhenBlank',
  (_case, style, expected) => {
    expect(isCatalogStyleBlank(style)).toBe(expected);
  },
);

const effectiveCases: Array<[string, string | null, string | null, string | null]> = [
  ['Own', '冷靜', '預設', '冷靜'],
  ['NullCatalog', null, '預設', '預設'],
  ['BlankCatalog', '  ', '預設', '預設'],
  ['NullDefault', null, null, null],
  ['BlankDefault', null, '  ', null],
  ['BothBlank', '  ', '  ', null],
];

// FR-CAT-09, TR-50: the effective style is the catalog's, else the default, else none.
test.each(effectiveCases)(
  'TestEffectiveStyle_%s_Read_OwnOrDefaultOrNull',
  (_case, style, defaultStyle, expected) => {
    expect(effectiveStyle(style, defaultStyle)).toBe(expected);
  },
);

// FR-CAT-02: a term is appended.
test('TestWithTermAdded_Term_Read_Appended', () => {
  const next = withTermAdded(catalog(), ['姫', '公主'], 9);
  expect(next.terms).toHaveLength(3);
  expect(next.terms[2]).toEqual(['姫', '公主']);
  expect(next.updatedAtMs).toBe(9);
});

// FR-CAT-02: a term is removed by its index.
test('TestWithTermRemoved_Index_Read_Removed', () => {
  const next = withTermRemoved(catalog(), 0, 9);
  expect(next.terms.map((term) => term[0])).toEqual(['魔王']);
  expect(next.updatedAtMs).toBe(9);
});

// FR-CAT-02: a term is rewritten at its index.
test('TestWithTermReplaced_Index_Read_Replaced', () => {
  const next = withTermReplaced(catalog(), 0, ['英雄', '英雄'], 9);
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
test.each(noteCases)('TestWithNotes_%s_Read_KeepsOneText', (_case, before, text, expected) => {
  const next = withNotes({ ...catalog(), notes: before }, text, 9);
  expect(next.notes).toBe(expected);
  expect(next.updatedAtMs).toBe(9);
});

const moveCases: Array<[string, number, MoveDirection, string[]]> = [
  ['Middle', 0, 1, ['b', 'a', 'c']],
  ['FirstBack', 0, -1, ['a', 'b', 'c']],
  ['LastForward', 2, 1, ['a', 'b', 'c']],
  ['OutOfRange', 9, -1, ['a', 'b', 'c']],
];

// FR-CAT-05: a move swaps neighbours and does nothing at an end or out of range.
test.each(moveCases)(
  'TestWithItemMoved_%s_Checked_SwappedOrUnchanged',
  (_case, index, direction, expected) => {
    expect(withItemMoved(['a', 'b', 'c'], index, direction)).toEqual(expected);
  },
);

// FR-CAT-05: terms are reordered in their stored order.
test('TestWithTermMoved_Term_Read_Reordered', () => {
  const next = withTermMoved(catalog(), 1, -1, 9);
  expect(next.terms.map((term) => term[0])).toEqual(['魔王', '勇者']);
  expect(next.updatedAtMs).toBe(9);
});

const validCases: Array<[string, Catalog, boolean]> = [
  ['Complete', catalog(), true],
  ['BlankName', { ...catalog(), name: ' ' }, false],
  ['EmptyStyle', { ...catalog(), style: '' }, false],
  ['EmptyNotes', { ...catalog(), notes: '' }, false],
  ['EmptyTerm', { ...catalog(), terms: [['勇者', '']] }, false],
];

// FR-CAT-01, FR-CAT-02, FR-STOR-04: a catalog needs a name and both sides of every term.
test.each(validCases)(
  'TestIsCatalogValid_%s_Checked_ValidOnlyWhenComplete',
  (_case, record, expected) => {
    expect(isCatalogValid(record)).toBe(expected);
  },
);

// TR-22: the catalog prefix is the literal the key is built from.
test('TestCatalogRecordPrefix_NoInput_Read_Prefix', () => {
  expect(CATALOG_RECORD_PREFIX).toBe('catalog:');
});

// TR-22: a catalog is stored under its site and work ID.
test('TestCatalogRecordKey_SiteAndWorkID_Computed_Prefixed', () => {
  expect(catalogRecordKey('kakuyomu', '101')).toBe('catalog:kakuyomu:101');
});

// TR-22: the site is part of the key.
test('TestCatalogRecordKey_DifferentSite_Computed_DifferentKey', () => {
  expect(catalogRecordKey('narou', '101')).not.toBe(catalogRecordKey('kakuyomu', '101'));
});
