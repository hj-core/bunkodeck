/** The novel sites the extension supports, in support order. */
export const SITE_IDS = ['kakuyomu', 'narou'] as const;

/** The novel sites the extension supports, in support order. */
export type SiteId = (typeof SITE_IDS)[number];

/** Whether a value is a supported site ID. */
export function isSiteId(value: string): value is SiteId {
  return (SITE_IDS as readonly string[]).includes(value);
}

/** The episode's paragraph sections, in episode order. */
export const PARAGRAPH_SECTIONS = ['preface', 'body', 'afterword'] as const;

/** One episode paragraph section. */
export type ParagraphSection = (typeof PARAGRAPH_SECTIONS)[number];

/** The episode's ordered sections, including the title. */
export const EPISODE_SECTIONS = ['title', ...PARAGRAPH_SECTIONS] as const;

/** One episode section. */
export type EpisodeSection = (typeof EPISODE_SECTIONS)[number];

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

/** One raw source item: its ID, its section and its raw parts. */
export interface RawSourceText {
  readonly id: string;
  readonly section: EpisodeSection;
  readonly parts: SourcePart[];
}

/** One raw episode title as extracted from the page, before shaping. */
export interface RawEpisodeTitle extends RawSourceText {
  /** The episode title's reserved section (TR-09). */
  readonly section: 'title';
}

/** One raw episode paragraph as extracted from the page, before shaping. */
export interface RawParagraph extends RawSourceText {
  /** The paragraph's episode section (TR-09). */
  readonly section: ParagraphSection;
}

/** The translation-item ID of one 0-based preface paragraph (TR-11). */
export function prefaceParagraphId(episodeId: string, index: number): string {
  return `${episodeId}:preface:${index}`;
}

/** The translation-item ID of one 0-based body paragraph (TR-11). */
export function bodyParagraphId(episodeId: string, index: number): string {
  return `${episodeId}:body:${index}`;
}

/** The translation-item ID of one 0-based afterword paragraph (TR-11). */
export function afterwordParagraphId(episodeId: string, index: number): string {
  return `${episodeId}:afterword:${index}`;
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
  /** The raw preface paragraphs in document order (TR-09, TR-05). */
  readonly preface: RawParagraph[];
  /** The raw body paragraphs in document order (TR-09, TR-05). */
  readonly body: RawParagraph[];
  /** The raw afterword paragraphs in document order (TR-09, TR-05). */
  readonly afterword: RawParagraph[];
}

/** Reads one supported novel site into the domain model. */
export interface SiteAdapter {
  match(url: string): boolean;
  parse(document: Document): RawEpisode;
}
