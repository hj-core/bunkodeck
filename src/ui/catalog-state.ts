import type { Catalog, TermPair } from '@/domain/types';

// The catalog record

/** A new catalog for one work, with no terms, notes or style. */
export function newCatalog(workId: string, name: string, now: number): Catalog {
  return { version: 2, workId, name, style: null, terms: [], notes: null, updatedAtMs: now };
}

/** The catalog with a new name (FR-CAT-01). */
export function renamedCatalog(catalog: Catalog, name: string, now: number): Catalog {
  return { ...catalog, name, updatedAtMs: now };
}

/** The catalog with its style set or replaced, or cleared when it is blank (FR-CAT-03). */
export function editedStyle(catalog: Catalog, style: string | null, now: number): Catalog {
  return {
    ...catalog,
    style: style === null || style.trim() === '' ? null : style,
    updatedAtMs: now,
  };
}

/** The catalog with one more term (FR-CAT-02). */
export function addedTerm(catalog: Catalog, term: TermPair, now: number): Catalog {
  return { ...catalog, terms: [...catalog.terms, term], updatedAtMs: now };
}

/** The catalog with the term at an index rewritten (FR-CAT-02). */
export function editedTerm(catalog: Catalog, index: number, term: TermPair, now: number): Catalog {
  const terms = catalog.terms.map((value, at) => (at === index ? term : value));
  return { ...catalog, terms, updatedAtMs: now };
}

/** The catalog without the term at an index (FR-CAT-02). */
export function removedTerm(catalog: Catalog, index: number, now: number): Catalog {
  return { ...catalog, terms: catalog.terms.filter((_, at) => at !== index), updatedAtMs: now };
}

/** The catalog with its notes text set, or cleared when it is blank (FR-CAT-03). */
export function editedNote(catalog: Catalog, note: string, now: number): Catalog {
  return { ...catalog, notes: note.trim() === '' ? null : note, updatedAtMs: now };
}

// Reordering

/** The direction a list item can move. */
export type Move = -1 | 1;

/** The list with the item at an index moved one place, unchanged at an end or out of range (FR-CAT-05). */
export function moved<T>(items: T[], index: number, move: Move): T[] {
  const target = index + move;
  if (index < 0 || index >= items.length || target < 0 || target >= items.length) {
    return items;
  }
  const next = [...items];
  const first = next[index];
  const second = next[target];
  if (first === undefined || second === undefined) {
    return items;
  }
  next[index] = second;
  next[target] = first;
  return next;
}

/** The catalog with one term moved (FR-CAT-05). */
export function movedTerm(catalog: Catalog, index: number, move: Move, now: number): Catalog {
  return { ...catalog, terms: moved(catalog.terms, index, move), updatedAtMs: now };
}

// Validation

/** Whether a catalog can be saved: a name, a non-empty style and note when set, and both sides of every term (FR-CAT-01 to FR-CAT-03). */
export function isCatalogValid(catalog: Catalog): boolean {
  return (
    catalog.name.trim() !== '' &&
    (catalog.style === null || catalog.style.trim() !== '') &&
    (catalog.notes === null || catalog.notes.trim() !== '') &&
    catalog.terms.every((term) => term[0].trim() !== '' && term[1].trim() !== '')
  );
}

// The catalog anchor

/** The options anchor that opens one work's catalog (TR-31). */
export function catalogAnchor(workId: string): string {
  return `#catalog/${encodeURIComponent(workId)}`;
}

/** The work ID of a `#catalog/<workId>` anchor, or null when it is absent or malformed (TR-49). */
export function anchorWorkId(hash: string): string | null {
  const prefix = '#catalog/';
  if (!hash.startsWith(prefix)) {
    return null;
  }
  try {
    const workId = decodeURIComponent(hash.slice(prefix.length));
    return /^\d+$/.test(workId) ? workId : null;
  } catch {
    return null;
  }
}
