import type { Catalog } from '@/domain/catalog';
import { SITE_IDS, type SiteId } from '@/domain/site';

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
