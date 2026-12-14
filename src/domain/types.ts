/** The providers the extension supports, in support order. */
export const PROVIDER_IDS = [
  'opencode-go',
  'opencode-zen',
  'gemini',
  'openai',
  'anthropic',
] as const;

/** The providers the extension supports, in support order. */
export type ProviderId = (typeof PROVIDER_IDS)[number];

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
  workId: string;
  episodeId: string;
  title: string;
  paragraphs: Paragraph[];
}

/** The schema version of every stored record. */
export type StoredRecordVersion = 1;

/** One provider's selected model. */
export interface ModelChoice {
  provider: ProviderId;
  model: string;
}

/** The extension-wide settings: the active provider and model, or null, and the view mode. */
export interface Settings {
  version: StoredRecordVersion;
  activeModel: ModelChoice | null;
  view: 'bilingual' | 'translation' | 'original';
}

/** A Japanese source term with its Traditional Chinese target. */
export interface TermPair {
  source: string;
  target: string;
  enabled: boolean;
}

/** The catalog of one novel. */
export interface Catalog {
  version: StoredRecordVersion;
  workId: string;
  name: string;
  /** The overall style instruction for the translation, or null. */
  style: string | null;
  terms: TermPair[];
  /** General translation guidance: character voice, style, terminology or context. */
  notes: string[];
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
  version: StoredRecordVersion;
  workId: string;
  episodeId: string;
  paragraphs: TranslatedParagraph[];
  /** The provider and model that produced the translation. */
  translatedBy: ModelChoice;
  /** Epoch milliseconds. */
  updatedAtMs: number;
}

/**
 * A partial translation of one episode, resumed when its key, provider and
 * model match and the catalog is not newer.
 */
export type Checkpoint = StoredTranslation;

/** The non-secret summary of a saved API key. */
export interface KeyHint {
  version: StoredRecordVersion;
  present: boolean;
  last4: string;
}
