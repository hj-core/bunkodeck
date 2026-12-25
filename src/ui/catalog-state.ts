import type { CatalogFileRead } from '@/domain/catalog';
import type { StorageFailure } from '@/domain/failure';
import { isSiteId, type SiteId } from '@/domain/site';
import { isRecordKeyPart } from '@/domain/storage';
import type { WorkerReply } from '@/messaging/protocol';

// Catalog files

/** The copy key of the editor's save control: C-18 unless an import replaces a stored catalog, then C-58 (FR-CAT-08). */
export function saveControlCopy(replacesStoredCatalog: boolean): 'save' | 'replace' {
  return replacesStoredCatalog ? 'replace' : 'save';
}

/**
 * The detail of a repair message: its issue paths, or the original failure's
 * detail, or its code when that is absent, so C-45 never shows empty
 * parentheses (TR-44, TR-46).
 */
export function repairDetail(issues: string[], failure: StorageFailure): string {
  return issues.length > 0 ? issues.join('; ') : (failure.detail ?? failure.code);
}

/**
 * Whether a catalog read reply leaves a stored record that the editor's save
 * replaces: a stored catalog, or a failure reply that may concern one (FR-CAT-08).
 */
export function isReplacementReply(reply: WorkerReply): boolean {
  return reply.type !== 'catalog' || reply.catalog !== null;
}

/** The longest download name, extension included. */
const MAX_FILE_NAME = 120;

/**
 * The largest catalog file the import reads: 64 MiB, above any catalog
 * exported from the storage quota (TR-51).
 */
export const MAX_CATALOG_FILE_BYTES = 64 * 1024 * 1024;

/** Whether a catalog file is small enough to read (TR-51). */
export function canReadCatalogFile(size: number): boolean {
  return size <= MAX_CATALOG_FILE_BYTES;
}

/** The download name of one catalog's file, with the raw suffix for a rescue copy (FR-CAT-07, TR-52). */
export function catalogFileName(site: SiteId, workId: string, isRescueCopy = false): string {
  const prefix = `catalog-${site}-`;
  const suffix = `${isRescueCopy ? '-raw' : ''}.json`;
  const safeWorkId = workId.replace(/[^A-Za-z0-9._-]/g, '_');
  const room = Math.max(1, MAX_FILE_NAME - prefix.length - suffix.length);
  return `${prefix}${safeWorkId.slice(0, room)}${suffix}`;
}

/** A catalog file that can be shown in the editor: valid or repair (TR-51). */
export type CatalogFileDraft = Exclude<CatalogFileRead, { kind: 'unreadable' }>;

/** The imperative API of the catalog editor, called by the section. */
export interface CatalogEditorHandle {
  /** Opens one work's catalog: the strict read first, then the repair read. */
  openWork(site: SiteId, workId: string): Promise<void>;
  /** Opens a parsed catalog file in the editor. */
  openImported(read: CatalogFileDraft, replacesStoredCatalog: boolean): void;
}

// The catalog anchor

/** One work's catalog identity: its site and work ID. */
export interface CatalogAnchor {
  readonly site: SiteId;
  readonly workId: string;
}

/** The options anchor that opens one work's catalog (TDD-001 §10). */
export function catalogAnchor(site: SiteId, workId: string): string {
  return `#catalog/${encodeURIComponent(site)}/${encodeURIComponent(workId)}`;
}

/**
 * The site and work ID of a `#catalog/<site>/<workId>` anchor, or null when it
 * is absent or malformed (TDD-001 §10).
 */
export function parseCatalogAnchor(hash: string): CatalogAnchor | null {
  const prefix = '#catalog/';
  if (!hash.startsWith(prefix)) {
    return null;
  }
  const segments = hash.slice(prefix.length).split('/');
  if (segments.length !== 2) {
    return null;
  }
  const [site, work] = segments;
  if (site === undefined || work === undefined || !isSiteId(site)) {
    return null;
  }
  try {
    const workId = decodeURIComponent(work);
    if (!isRecordKeyPart(workId) || workId.includes('/')) {
      return null;
    }
    return { site, workId };
  } catch {
    return null;
  }
}
