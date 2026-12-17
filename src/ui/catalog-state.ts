import type { Catalog, StoredTranslation, TermPair } from '@/domain/types';

// The catalog record

/** A new catalog for one work, with no terms, notes or style. */
export function newCatalog(workId: string, name: string, now: number): Catalog {
  return { version: 1, workId, name, style: null, terms: [], notes: [], updatedAtMs: now };
}

/** The catalog with a new name (FR-CAT-01). */
export function renamedCatalog(catalog: Catalog, name: string, now: number): Catalog {
  return { ...catalog, name, updatedAtMs: now };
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

/** The catalog with one more note (FR-CAT-03). */
export function addedNote(catalog: Catalog, note: string, now: number): Catalog {
  return { ...catalog, notes: [...catalog.notes, note], updatedAtMs: now };
}

/** The catalog with one note rewritten (FR-CAT-03). */
export function editedNote(catalog: Catalog, index: number, note: string, now: number): Catalog {
  const notes = catalog.notes.map((value, at) => (at === index ? note : value));
  return { ...catalog, notes, updatedAtMs: now };
}

/** The catalog without the note at an index (FR-CAT-03). */
export function removedNote(catalog: Catalog, index: number, now: number): Catalog {
  return { ...catalog, notes: catalog.notes.filter((_, at) => at !== index), updatedAtMs: now };
}

/** The catalog with its single style set or replaced (FR-CAT-03). */
export function styledCatalog(catalog: Catalog, style: string | null, now: number): Catalog {
  return {
    ...catalog,
    style: style === null || style.trim() === '' ? null : style,
    updatedAtMs: now,
  };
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

/** The catalog with one note moved (FR-CAT-05). */
export function movedNote(catalog: Catalog, index: number, move: Move, now: number): Catalog {
  return { ...catalog, notes: moved(catalog.notes, index, move), updatedAtMs: now };
}

// Validation

/** Whether a catalog can be saved: it has a name and every term has both sides (FR-CAT-01, FR-CAT-02). */
export function isCatalogValid(catalog: Catalog): boolean {
  return (
    catalog.name.trim() !== '' &&
    catalog.terms.every((term) => term.source.trim() !== '' && term.target.trim() !== '')
  );
}

// Stored translations

/** The stored translations, newest first for the list (TR-26). */
export function newestFirst(records: StoredTranslation[]): StoredTranslation[] {
  return [...records].sort((a, b) => b.updatedAtMs - a.updatedAtMs);
}

// The catalog anchor

/** The options anchor that opens one work's catalog (TR-31). */
export function catalogAnchor(workId: string): string {
  return `#catalog/${encodeURIComponent(workId)}`;
}

/** The work ID of a `#catalog/<workId>` anchor, or null when it is absent or malformed (TR-31). */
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
