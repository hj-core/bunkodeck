import type { SiteId } from './site';

/** The schema version of the catalog record. */
export type CatalogRecordVersion = 3;

/** A Japanese source term with its Traditional Chinese target, as `[source, target]`. */
export type TermPair = [string, string];

/** The catalog of one novel. */
export interface Catalog {
  version: CatalogRecordVersion;
  /** The site of the work, which with its work ID identifies the catalog. */
  site: SiteId;
  workId: string;
  name: string;
  /** The overall style instruction for the translation, or null. */
  style: string | null;
  terms: TermPair[];
  /** Specific translation guidance in one text, which may hold several notes, or null. */
  notes: string | null;
  /** Epoch milliseconds. */
  updatedAtMs: number;
}

/** A catalog opened for repair: the editable draft and the paths that failed. */
export interface CatalogRepair {
  catalog: Catalog;
  /** The sanitized issue paths, never a stored value. */
  issues: string[];
}

/**
 * Reads, writes and deletes the catalog of each novel.
 * @throws {StorageError} when the storage operation fails.
 */
export interface CatalogStore {
  read(site: SiteId, workId: string): Promise<Catalog | null>;
  /** Reads a catalog that failed its schema for repair, or null when it is not trustworthy. */
  readForRepair(site: SiteId, workId: string): Promise<CatalogRepair | null>;
  /** Reads one catalog's stored value unchanged, or undefined when the record is absent. */
  readRaw(site: SiteId, workId: string): Promise<unknown>;
  list(): Promise<Catalog[]>;
  write(catalog: Catalog): Promise<void>;
  delete(site: SiteId, workId: string): Promise<void>;
}
