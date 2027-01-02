import type { SiteAdapter } from '@/domain/site';
import { kakuyomuAdapter, kakuyomuPage, kakuyomuPageKind } from './kakuyomu';
import { narouAdapter, narouPage, narouPageKind } from './narou';
import type { PageKind } from './reading';

/** One supported site: its adapter and the page readers the content script needs. */
export interface SiteAdapterEntry {
  readonly adapter: SiteAdapter;
  /** Reads the episode body element, or null when the page has none. */
  readonly readBodyElement: (document: Document) => HTMLElement | null;
  /** Maps translation-item IDs for one episode to their source elements (TR-104). */
  readonly readSourceElements: (
    document: Document,
    episodeId: string,
  ) => ReadonlyMap<string, HTMLElement>;
  /** Whether a matched page is an episode or a work page without one (TR-10, TR-103). */
  readonly readPageKind: (document: Document) => PageKind;
}

/** The supported sites, in support order. */
export const SITE_ADAPTERS: readonly SiteAdapterEntry[] = [
  { adapter: kakuyomuAdapter, ...kakuyomuPage, readPageKind: kakuyomuPageKind },
  { adapter: narouAdapter, ...narouPage, readPageKind: narouPageKind },
];

/** The entry of the first adapter that matches the URL, or null. */
export function findSiteAdapterEntry(url: string): SiteAdapterEntry | null {
  return SITE_ADAPTERS.find((entry) => entry.adapter.match(url)) ?? null;
}
