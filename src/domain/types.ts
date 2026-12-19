/** The providers the extension supports, in support order. */
export const PROVIDER_IDS = ['opencode-go', 'opencode-zen', 'gemini'] as const;

/** The providers the extension supports, in support order. */
export type ProviderId = (typeof PROVIDER_IDS)[number];

/** The novel sites the extension supports, in support order. */
export const SITE_IDS = ['kakuyomu', 'narou'] as const;

/** The novel sites the extension supports, in support order. */
export type SiteId = (typeof SITE_IDS)[number];

/** A run of plain text in a paragraph. */
export interface TextPart {
  kind: 'text';
  text: string;
}

/** A ruby base with its reading. */
export interface RubyPart {
  kind: 'ruby';
  base: string;
  reading: string;
}

/** One piece of a paragraph: plain text, or a base with its ruby reading. */
export type ParagraphPart = TextPart | RubyPart;

/** One body paragraph of an episode. */
export interface Paragraph {
  /**
   * The episode ID, a separator and the 0-based document index. A divider is an
   * ordinary paragraph and keeps its ID.
   */
  id: string;
  /** The Japanese source, kept as parts so a ruby pair survives to prompt assembly. */
  parts: ParagraphPart[];
}

/** An episode read from a supported page. */
export interface Episode {
  /** The site the episode was read from. */
  site: SiteId;
  workId: string;
  episodeId: string;
  title: string;
  paragraphs: Paragraph[];
}

/** The schema version of the settings record. */
export type SettingsRecordVersion = 2;

/** The schema version of the catalog record. */
export type CatalogRecordVersion = 3;

/** The schema version of the episode records: the translation and the checkpoint. */
export type EpisodeRecordVersion = 3;

/** The schema version of the key-hint record. */
export type KeyHintRecordVersion = 1;

/** One provider's selected model. */
export interface ModelChoice {
  provider: ProviderId;
  model: string;
}

/**
 * The extension-wide settings: the active provider and model, or null, the
 * default translation style, and the view mode.
 */
export interface Settings {
  version: SettingsRecordVersion;
  view: 'bilingual' | 'translation' | 'original';
  activeModel: ModelChoice | null;
  /** The style a catalog with none inherits, or null (FR-CAT-06). */
  defaultStyle: string | null;
}

/** A Japanese source term with its Traditional Chinese target, as `[source, target]`. */
export type TermPair = [string, string];

/** The catalog of one novel. */
export interface Catalog {
  version: CatalogRecordVersion;
  /** The site of the work, which with its work ID identifies the catalog. */
  site: SiteId;
  workId: string;
  name: string;
  /** The overall style instruction for the translation, or null. */
  style: string | null;
  terms: TermPair[];
  /** Specific translation guidance in one text, which may hold several notes, or null. */
  notes: string | null;
  /** Epoch milliseconds. */
  updatedAtMs: number;
}

/** One translated paragraph. */
export interface TranslatedParagraph {
  id: string;
  text: string;
}

/** A completed translation of one episode. */
export interface StoredTranslation {
  version: EpisodeRecordVersion;
  /** The site of the episode, which with its work and episode ID identifies the record. */
  site: SiteId;
  workId: string;
  episodeId: string;
  /** The fingerprint of the source this translation was made from, or null when unknown. */
  sourceFingerprint: string | null;
  paragraphs: TranslatedParagraph[];
  /** The provider and model that produced the translation. */
  translatedBy: ModelChoice;
  /** Epoch milliseconds. */
  updatedAtMs: number;
}

/**
 * A partial translation of one episode, resumed when its key, provider and
 * model match and the source is unchanged.
 */
export type Checkpoint = StoredTranslation;

/** The non-secret summary of a saved API key. */
export interface KeyHint {
  version: KeyHintRecordVersion;
  present: boolean;
  last4: string;
}
