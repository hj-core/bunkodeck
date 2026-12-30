/** The novel sites the extension supports, in support order. */
export const SITE_IDS = ['kakuyomu', 'narou'] as const;

/** The novel sites the extension supports, in support order. */
export type SiteId = (typeof SITE_IDS)[number];

/** Whether a value is a supported site ID. */
export function isSiteId(value: string): value is SiteId {
  return (SITE_IDS as readonly string[]).includes(value);
}

/** A run of plain text in a paragraph. */
export interface TextPart {
  readonly kind: 'text';
  readonly text: string;
}

/** A ruby base with its reading. */
export interface RubyPart {
  readonly kind: 'ruby';
  readonly base: string;
  readonly reading: string;
}

/** One piece of a title or paragraph: plain text, or a base with its ruby reading. */
export type SourcePart = TextPart | RubyPart;

/** The raw parts of a work title before shaping. */
export type RawWorkTitle = SourcePart[];

/** One raw episode title as extracted from the page, before shaping. */
export interface RawEpisodeTitle {
  /** The episode ID and the reserved title suffix (TR-92). */
  readonly id: string;
  /** The episode title as raw parts, keeping each ruby pair as base and reading. */
  readonly parts: SourcePart[];
}

/** One raw body paragraph as extracted from the page, before shaping. */
export interface RawParagraph {
  /**
   * The episode ID, a separator and the 0-based document index. A divider is an
   * ordinary paragraph and keeps its ID.
   */
  readonly id: string;
  /** The Japanese source as raw parts, keeping each ruby pair as base and reading. */
  readonly parts: SourcePart[];
}

/** The translation-item ID of one 0-based body paragraph (TR-11). */
export function paragraphId(episodeId: string, index: number): string {
  return `${episodeId}:${index}`;
}

/** The reserved translation-item ID of an episode's title (TR-92). */
export function episodeTitleId(episodeId: string): string {
  return `${episodeId}:title`;
}

/** The identity of an episode from its URL: its site, work and episode IDs. */
export interface EpisodeUrl {
  /** The site the episode was read from. */
  readonly site: SiteId;
  readonly workId: string;
  readonly episodeId: string;
}

/** A raw episode extracted from a supported page, before shaping. */
export interface RawEpisode extends EpisodeUrl {
  /** The work title as raw parts, keeping ruby base and reading (TR-09, TR-11). */
  readonly workTitle: RawWorkTitle;
  /** The episode-title item with its reserved ID and raw parts (TR-09, TR-11). */
  readonly episodeTitle: RawEpisodeTitle;
  readonly paragraphs: RawParagraph[];
}

/** Reads one supported novel site into the domain model. */
export interface SiteAdapter {
  match(url: string): boolean;
  parse(document: Document): RawEpisode;
}
