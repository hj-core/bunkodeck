import type { Catalog, TermPair } from '@/domain/catalog';
import { SITE_IDS, type SiteId } from '@/domain/site';

// The catalog record

/** A new catalog for one work, with no terms, notes or style. */
export function newCatalog(site: SiteId, workId: string, name: string, now: number): Catalog {
  return { version: 3, site, workId, name, style: null, terms: [], notes: null, updatedAtMs: now };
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

/** Whether a catalog style is blank (null or whitespace only), so the default applies (FR-CAT-06). */
export function inheritsDefaultStyle(style: string | null): boolean {
  return style === null || style.trim() === '';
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

// Catalog files

/** A catalog file as the editor reads it (TR-51): a catalog, a marked draft, or an unreadable detail. */
export type ImportedCatalog =
  | { readonly kind: 'valid'; readonly catalog: Catalog }
  | { readonly kind: 'repair'; readonly catalog: Catalog; readonly issues: string[] }
  | { readonly kind: 'unreadable'; readonly detail: string };

/** The copy key of the editor's save control: C-18 for a new catalog, C-58 for a stored one (FR-CAT-08). */
export function saveAction(existing: boolean): 'save' | 'replace' {
  return existing ? 'replace' : 'save';
}

/** The download name of one catalog's file, with the raw suffix for a rescue copy (TR-52). */
export function catalogFileName(site: SiteId, workId: string, raw = false): string {
  const safeWorkId = workId.replace(/[^A-Za-z0-9._-]/g, '_');
  return `catalog-${site}-${safeWorkId}${raw ? '-raw' : ''}.json`;
}

// The catalog anchor

/** One work's catalog identity: its site and work ID. */
export interface CatalogAnchor {
  site: SiteId;
  workId: string;
}

/** The options anchor that opens one work's catalog (TR-31). */
export function catalogAnchor(site: SiteId, workId: string): string {
  return `#catalog/${encodeURIComponent(site)}/${encodeURIComponent(workId)}`;
}

/**
 * The site and work ID of a `#catalog/<site>/<workId>` anchor, or null when it
 * is absent or malformed (TR-49).
 */
export function anchorCatalog(hash: string): CatalogAnchor | null {
  const prefix = '#catalog/';
  if (!hash.startsWith(prefix)) {
    return null;
  }
  const segments = hash.slice(prefix.length).split('/');
  if (segments.length !== 2) {
    return null;
  }
  const [site, work] = segments;
  if (site === undefined || work === undefined || !(SITE_IDS as readonly string[]).includes(site)) {
    return null;
  }
  try {
    const workId = decodeURIComponent(work);
    if (workId === '' || workId.includes(':') || workId.includes('/')) {
      return null;
    }
    return { site: site as SiteId, workId };
  } catch {
    return null;
  }
}
