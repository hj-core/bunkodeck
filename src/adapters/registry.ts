import type { SiteAdapter } from '@/domain/site';
import { kakuyomuAdapter, kakuyomuPage } from './kakuyomu';
import { narouAdapter, narouPage } from './narou';

/** One supported site: its adapter and the page readers the content script needs. */
export interface SiteAdapterEntry {
  readonly adapter: SiteAdapter;
  /** Reads the episode body element, or null when the page has none. */
  readonly readBodyElement: (document: Document) => HTMLElement | null;
  /** Reads the body paragraph elements, in document order. */
  readonly readParagraphElements: (document: Document) => HTMLElement[];
}

/** The supported sites, in support order. */
export const SITE_ADAPTERS: readonly SiteAdapterEntry[] = [
  { adapter: kakuyomuAdapter, ...kakuyomuPage },
  { adapter: narouAdapter, ...narouPage },
];

/** The entry of the first adapter that matches the URL, or null. */
export function findSiteAdapterEntry(url: string): SiteAdapterEntry | null {
  return SITE_ADAPTERS.find((entry) => entry.adapter.match(url)) ?? null;
}
