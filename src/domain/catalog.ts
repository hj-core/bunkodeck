import type { SiteId } from './site';
import { isBlankText } from './text';

/** The schema version of the catalog record. */
export const CATALOG_RECORD_VERSION = 3 as const;

/** The type of the catalog record's schema version. */
export type CatalogRecordVersion = typeof CATALOG_RECORD_VERSION;

/** A Japanese source term with its Traditional Chinese target, as `[source, target]`. */
export type TermPair = [string, string];

/** The catalog of one novel. */
export interface Catalog {
  readonly version: CatalogRecordVersion;
  /** The site of the work, which with its work ID identifies the catalog. */
  readonly site: SiteId;
  readonly workId: string;
  readonly name: string;
  /** The overall style instruction for the translation, or null. */
  readonly style: string | null;
  readonly terms: TermPair[];
  /** Specific translation guidance in one text, which may hold several notes, or null. */
  readonly notes: string | null;
  /** Epoch milliseconds. */
  readonly updatedAtMs: number;
}

// The catalog record

/** A new catalog for one work, with no terms, notes or style. */
export function newCatalog(site: SiteId, workId: string, name: string, now: number): Catalog {
  return {
    version: CATALOG_RECORD_VERSION,
    site,
    workId,
    name,
    style: null,
    terms: [],
    notes: null,
    updatedAtMs: now,
  };
}

/** The catalog with a new name (FR-CAT-01). */
export function withName(catalog: Catalog, name: string, now: number): Catalog {
  return { ...catalog, name, updatedAtMs: now };
}

/** The catalog with its style set or replaced, or cleared when it is blank (FR-CAT-03). */
export function withStyle(catalog: Catalog, style: string | null, now: number): Catalog {
  return {
    ...catalog,
    style: isBlankText(style) ? null : style,
    updatedAtMs: now,
  };
}

/** The catalog with one more term (FR-CAT-02). */
export function withTermAdded(catalog: Catalog, term: TermPair, now: number): Catalog {
  return { ...catalog, terms: [...catalog.terms, term], updatedAtMs: now };
}

/** The catalog with the term at an index replaced (FR-CAT-02). */
export function withTermReplaced(
  catalog: Catalog,
  index: number,
  term: TermPair,
  now: number,
): Catalog {
  const terms = catalog.terms.map((value, at) => (at === index ? term : value));
  return { ...catalog, terms, updatedAtMs: now };
}

/** The catalog without the term at an index (FR-CAT-02). */
export function withTermRemoved(catalog: Catalog, index: number, now: number): Catalog {
  return { ...catalog, terms: catalog.terms.filter((_, at) => at !== index), updatedAtMs: now };
}

/** The catalog with its notes text set, or cleared when it is blank (FR-CAT-03). */
export function withNotes(catalog: Catalog, notes: string, now: number): Catalog {
  return { ...catalog, notes: isBlankText(notes) ? null : notes, updatedAtMs: now };
}

// Reordering

/** The direction a list item can move. */
export type MoveDirection = -1 | 1;

/** The list with the item at an index moved one place, unchanged at an end or out of range (FR-CAT-05). */
export function withItemMoved<T>(items: T[], index: number, direction: MoveDirection): T[] {
  const target = index + direction;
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
export function withTermMoved(
  catalog: Catalog,
  index: number,
  direction: MoveDirection,
  now: number,
): Catalog {
  return { ...catalog, terms: withItemMoved(catalog.terms, index, direction), updatedAtMs: now };
}

// Validation

/** Whether a catalog can be saved: a name, a non-empty style and note when set, and both sides of every term (FR-CAT-01 to FR-CAT-03, FR-STOR-04). */
export function isCatalogValid(catalog: Catalog): boolean {
  return (
    catalog.name.trim() !== '' &&
    (catalog.style === null || catalog.style.trim() !== '') &&
    (catalog.notes === null || catalog.notes.trim() !== '') &&
    catalog.terms.every((term) => term[0].trim() !== '' && term[1].trim() !== '')
  );
}

// Style resolution

/** Whether a catalog style is blank (null or whitespace only), so the default applies (FR-CAT-09). */
export function isCatalogStyleBlank(style: string | null): boolean {
  return isBlankText(style);
}

/**
 * The style a translation uses: the catalog's own style, else the default,
 * else none. A blank value counts as absent (FR-CAT-09, TR-50).
 */
export function effectiveStyle(style: string | null, defaultStyle: string | null): string | null {
  if (!isBlankText(style)) {
    return style;
  }
  return isBlankText(defaultStyle) ? null : defaultStyle;
}

/** A catalog opened for repair: the editable draft and the paths that failed. */
export interface CatalogRepair {
  readonly catalog: Catalog;
  /** The sanitized issue paths, never a stored value. */
  readonly issues: string[];
}

/**
 * The outcome of reading a catalog file (TR-51): a valid catalog, a readable
 * file with invalid leaves to edit, or the detail of a file that cannot be shown.
 */
export type CatalogFileRead =
  | { readonly kind: 'valid'; readonly catalog: Catalog }
  | ({ readonly kind: 'repair' } & CatalogRepair)
  | { readonly kind: 'unreadable'; readonly detail: string };

// Storage identity

/** The storage-key prefix of catalog records. */
export const CATALOG_RECORD_PREFIX = 'catalog:';

/** Derives the storage key of one novel's catalog. */
export function catalogRecordKey(site: SiteId, workId: string): string {
  return `${CATALOG_RECORD_PREFIX}${site}:${workId}`;
}

/**
 * Reads, writes and deletes the catalog of each novel.
 * @throws A storage failure when the storage operation fails (TR-44).
 */
export interface CatalogStore {
  read(site: SiteId, workId: string): Promise<Catalog | null>;
  /** Reads a catalog that failed its schema for repair, or null when it is not trustworthy. */
  readForRepair(site: SiteId, workId: string): Promise<CatalogRepair | null>;
  /** Reads one catalog's stored value unchanged, or undefined when the record is absent. */
  readRaw(site: SiteId, workId: string): Promise<unknown | undefined>;
  list(): Promise<Catalog[]>;
  write(catalog: Catalog): Promise<void>;
  delete(site: SiteId, workId: string): Promise<void>;
}
