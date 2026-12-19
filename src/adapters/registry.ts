import type { SiteAdapter } from '@/domain/ports';
import {
  kakuyomuAdapter,
  episodeBody as kakuyomuBody,
  episodeParagraphs as kakuyomuParagraphs,
} from './kakuyomu';
import {
  narouAdapter,
  episodeBody as narouBody,
  episodeParagraphs as narouParagraphs,
} from './narou';

/** One supported site: its adapter and the page readers the content script needs. */
export interface SiteAdapterEntry {
  readonly adapter: SiteAdapter;
  /** The episode body element, or null when the page has none. */
  readonly body: (document: Document) => HTMLElement | null;
  /** The body paragraph elements, in document order. */
  readonly paragraphs: (document: Document) => HTMLElement[];
}

/** The supported sites, in support order. */
export const SITE_ADAPTERS: readonly SiteAdapterEntry[] = [
  {
    adapter: kakuyomuAdapter,
    body: kakuyomuBody,
    paragraphs: kakuyomuParagraphs,
  },
  {
    adapter: narouAdapter,
    body: narouBody,
    paragraphs: narouParagraphs,
  },
];

/** The entry of the first adapter that matches the URL, or null. */
export function findSiteAdapter(url: string): SiteAdapterEntry | null {
  return SITE_ADAPTERS.find((entry) => entry.adapter.match(url)) ?? null;
}
