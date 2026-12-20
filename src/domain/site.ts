import type { Episode } from './translation';

/** The novel sites the extension supports, in support order. */
export const SITE_IDS = ['kakuyomu', 'narou'] as const;

/** The novel sites the extension supports, in support order. */
export type SiteId = (typeof SITE_IDS)[number];

/** Reads one supported novel site into the domain model. */
export interface SiteAdapter {
  match(url: string): boolean;
  parse(document: Document): Episode;
}
