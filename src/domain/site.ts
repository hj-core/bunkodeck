import type { RawEpisode } from './translation';

/** The novel sites the extension supports, in support order. */
export const SITE_IDS = ['kakuyomu', 'narou'] as const;

/** The novel sites the extension supports, in support order. */
export type SiteId = (typeof SITE_IDS)[number];

/** Whether a value is a supported site ID. */
export function isSiteId(value: string): value is SiteId {
  return (SITE_IDS as readonly string[]).includes(value);
}

/** Reads one supported novel site into the domain model. */
export interface SiteAdapter {
  match(url: string): boolean;
  parse(document: Document): RawEpisode;
}
