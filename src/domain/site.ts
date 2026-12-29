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

/** One piece of a paragraph: plain text, or a base with its ruby reading. */
export type ParagraphPart = TextPart | RubyPart;

/** One raw body paragraph as extracted from the page, before shaping. */
export interface RawParagraph {
  /**
   * The episode ID, a separator and the 0-based document index. A divider is an
   * ordinary paragraph and keeps its ID.
   */
  readonly id: string;
  /** The Japanese source as raw parts, keeping each ruby pair as base and reading. */
  readonly parts: ParagraphPart[];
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
  readonly workTitle: string;
  readonly episodeTitle: string;
  readonly paragraphs: RawParagraph[];
}

/** Reads one supported novel site into the domain model. */
export interface SiteAdapter {
  match(url: string): boolean;
  parse(document: Document): RawEpisode;
}
