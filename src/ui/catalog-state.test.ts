import { expect, test } from 'vitest';
import type { Catalog, StoredTranslation } from '@/domain/types';
import {
  addedNote,
  addedTerm,
  anchorWorkId,
  catalogAnchor,
  editedNote,
  editedTerm,
  isCatalogValid,
  moved,
  movedNote,
  movedTerm,
  newCatalog,
  newestFirst,
  removedNote,
  removedTerm,
  renamedCatalog,
  styledCatalog,
} from './catalog-state';

/** A catalog with two terms and one note. */
function catalog(): Catalog {
  return {
    version: 1,
    workId: '101',
    name: '作品',
    style: null,
    terms: [
      { source: '勇者', target: '勇者' },
      { source: '魔王', target: '魔王' },
    ],
    notes: ['一人称'],
    updatedAtMs: 1,
  };
}

/** A stored translation. */
function translation(episodeId: string, updatedAtMs: number): StoredTranslation {
  return {
    version: 2,
    workId: '101',
    episodeId,
    sourceFingerprint: null,
    paragraphs: [],
    translatedBy: { provider: 'opencode-go', model: 'm1' },
    updatedAtMs,
  };
}

// FR-CAT-01: a new catalog is named for one work and holds nothing yet.
test('TestNewCatalog_Work_Read_EmptyCatalog', () => {
  expect(newCatalog('101', '作品', 5)).toEqual({
    version: 1,
    workId: '101',
    name: '作品',
    style: null,
    terms: [],
    notes: [],
    updatedAtMs: 5,
  });
});

// TR-25: a rename touches the record's time.
test('TestRenamedCatalog_Name_Read_Renamed', () => {
  expect(renamedCatalog(catalog(), '新名', 9)).toMatchObject({ name: '新名', updatedAtMs: 9 });
});

// FR-CAT-02: a term is appended.
test('TestAddedTerm_Term_Read_Appended', () => {
  const next = addedTerm(catalog(), { source: '姫', target: '公主' }, 9);
  expect(next.terms).toHaveLength(3);
  expect(next.terms[2]).toEqual({ source: '姫', target: '公主' });
  expect(next.updatedAtMs).toBe(9);
});

// FR-CAT-02: a term is removed by its index.
test('TestRemovedTerm_Index_Read_Removed', () => {
  const next = removedTerm(catalog(), 0, 9);
  expect(next.terms.map((term) => term.source)).toEqual(['魔王']);
  expect(next.updatedAtMs).toBe(9);
});

// FR-CAT-02: a term is rewritten at its index.
test('TestEditedTerm_Index_Read_Rewritten', () => {
  const next = editedTerm(catalog(), 0, { source: '英雄', target: '英雄' }, 9);
  expect(next.terms[0]).toEqual({ source: '英雄', target: '英雄' });
  expect(next.terms[1]).toEqual({ source: '魔王', target: '魔王' });
  expect(next.updatedAtMs).toBe(9);
});

// FR-CAT-03: a note is appended.
test('TestAddedNote_Note_Read_Appended', () => {
  const next = addedNote(catalog(), '丁寧語', 9);
  expect(next.notes).toEqual(['一人称', '丁寧語']);
  expect(next.updatedAtMs).toBe(9);
});

// FR-CAT-03: one note is rewritten in place.
test('TestEditedNote_Index_Read_Rewritten', () => {
  const twoNotes = addedNote(catalog(), '丁寧語', 9);
  const next = editedNote(twoNotes, 0, '三人称', 10);
  expect(next.notes).toEqual(['三人称', '丁寧語']);
  expect(next.updatedAtMs).toBe(10);
});

// FR-CAT-03: a note is removed by its index.
test('TestRemovedNote_Index_Read_Removed', () => {
  const twoNotes = addedNote(catalog(), '丁寧語', 9);
  const next = removedNote(twoNotes, 0, 10);
  expect(next.notes).toEqual(['丁寧語']);
  expect(next.updatedAtMs).toBe(10);
});

// FR-CAT-03: one style only - setting it again replaces it, and blank removes it.
test('TestStyledCatalog_Style_Read_SingleReplaced', () => {
  const first = styledCatalog(catalog(), '簡潔', 9);
  expect(first.style).toBe('簡潔');
  const second = styledCatalog(first, '雅致', 10);
  expect(second.style).toBe('雅致');
  expect(second.updatedAtMs).toBe(10);
  expect(styledCatalog(second, '', 11).style).toBeNull();
});

// FR-CAT-05: a move swaps neighbours and does nothing at an end or out of range.
test('TestMoved_Index_Checked_SwappedOrUnchanged', () => {
  const items = ['a', 'b', 'c'];
  expect(moved(items, 0, 1)).toEqual(['b', 'a', 'c']);
  expect(moved(items, 0, -1)).toEqual(items);
  expect(moved(items, 2, 1)).toEqual(items);
  expect(moved(items, 9, -1)).toEqual(items);
});

// FR-CAT-05: terms and notes are reordered in their stored order.
test('TestMovedTerm_Term_Read_Reordered', () => {
  const next = movedTerm(catalog(), 1, -1, 9);
  expect(next.terms.map((term) => term.source)).toEqual(['魔王', '勇者']);
  expect(next.updatedAtMs).toBe(9);
});

// FR-CAT-05: the notes keep the moved order.
test('TestMovedNote_Note_Read_Reordered', () => {
  const twoNotes = addedNote(catalog(), '丁寧語', 9);
  const next = movedNote(twoNotes, 1, -1, 10);
  expect(next.notes).toEqual(['丁寧語', '一人称']);
  expect(next.updatedAtMs).toBe(10);
});

// FR-CAT-01, FR-CAT-02: a catalog needs a name and both sides of every term.
test('TestIsCatalogValid_Catalog_Checked_Valid', () => {
  expect(isCatalogValid(catalog())).toBe(true);
  expect(isCatalogValid({ ...catalog(), name: ' ' })).toBe(false);
  expect(isCatalogValid({ ...catalog(), terms: [{ source: '勇者', target: '' }] })).toBe(false);
});

// TR-26: the stored translations are listed newest first, without reordering the input.
test('TestNewestFirst_Records_Read_Sorted', () => {
  const records = [translation('1', 5), translation('2', 9), translation('3', 7)];
  expect(newestFirst(records).map((record) => record.episodeId)).toEqual(['2', '3', '1']);
  expect(records[0]?.episodeId).toBe('1');
});

// TR-31: the catalog anchor yields a numeric work ID, and nothing for an absent or malformed one.
test('TestAnchorWorkID_Hash_Read_WorkID', () => {
  expect(anchorWorkId('#catalog/101')).toBe('101');
  expect(anchorWorkId('#catalog/')).toBeNull();
  expect(anchorWorkId('#catalog/abc')).toBeNull();
  expect(anchorWorkId('#catalog/101/extra')).toBeNull();
  expect(anchorWorkId('#catalog/%')).toBeNull();
  expect(anchorWorkId('#catalog')).toBeNull();
  expect(anchorWorkId('')).toBeNull();
});

// TR-31: the anchor the popup opens round-trips through the parser.
test('TestCatalogAnchor_WorkID_Built_Hash', () => {
  expect(catalogAnchor('101')).toBe('#catalog/101');
  expect(anchorWorkId(catalogAnchor('101'))).toBe('101');
});
