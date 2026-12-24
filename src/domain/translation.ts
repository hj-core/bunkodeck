import type { ModelChoice } from './provider';
import type { SiteId } from './site';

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

/** One body paragraph of a shaped episode: its ID and rendered Japanese source text. */
export interface Paragraph {
  /** The episode ID, a separator and the 0-based document index. */
  readonly id: string;
  /** The shaped source text, as the prompt and export render it. */
  readonly text: string;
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
  readonly title: string;
  readonly paragraphs: RawParagraph[];
}

/** An episode read from a supported page and shaped into rendered source text. */
export interface Episode extends EpisodeUrl {
  readonly title: string;
  readonly paragraphs: Paragraph[];
  /** The fingerprint of the raw source parts this episode was shaped from (TR-28). */
  readonly sourceFingerprint: string;
}

/** One translated paragraph. */
export interface TranslatedParagraph {
  readonly id: string;
  readonly text: string;
}

/** The schema version of the episode records: the translation and the checkpoint. */
export const EPISODE_RECORD_VERSION = 3 as const;

/** The type of the episode records' schema version. */
export type EpisodeRecordVersion = typeof EPISODE_RECORD_VERSION;

/** A completed translation of one episode. */
export interface StoredTranslation {
  readonly version: EpisodeRecordVersion;
  /** The site of the episode, which with its work and episode ID identifies the record. */
  readonly site: SiteId;
  readonly workId: string;
  readonly episodeId: string;
  /** The provider and model that produced the translation. */
  readonly translatedBy: ModelChoice;
  readonly paragraphs: TranslatedParagraph[];
  /** The fingerprint of the source this translation was made from, or null when unknown. */
  readonly sourceFingerprint: string | null;
  /** Epoch milliseconds. */
  readonly updatedAtMs: number;
}

/**
 * A partial translation of one episode, resumed when its key, provider and
 * model match and the source is unchanged. It has the stored-translation shape
 * under the checkpoint key kind.
 */
export interface Checkpoint extends StoredTranslation {}

// Storage identity

/**
 * The two records kept per translated episode: the completed translation, and
 * the checkpoint written when the leading complete prefix advances. A
 * checkpoint resumes an interrupted run only when its key, provider and model
 * match and the source is unchanged; it is discarded on a mismatch and deleted
 * on completion or when stored translations are cleared.
 */
export type EpisodeRecordKind = 'translation' | 'checkpoint';

/** The fields that identify one stored record of an episode. */
export interface EpisodeRecordKeyInput {
  readonly kind: EpisodeRecordKind;
  readonly site: SiteId;
  readonly workId: string;
  readonly episodeId: string;
}

/** Derives the storage key of an episode record. */
export function episodeRecordKey({ kind, site, workId, episodeId }: EpisodeRecordKeyInput): string {
  return `${kind}:${site}:${workId}:${episodeId}`;
}

/** The storage-key prefix of one record kind. */
export function episodeRecordPrefix(kind: EpisodeRecordKind): string {
  return `${kind}:`;
}

// Export formats

/** The file formats of an episode export (FR-EXPORT-01). */
export const EXPORT_FORMATS = ['html', 'markdown'] as const;

/** One file format of an episode export. */
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/**
 * Reads, writes, deletes and clears stored translations and checkpoints.
 * @throws {StorageError} when the storage operation fails.
 */
export interface EpisodeStore {
  readTranslation(key: string): Promise<StoredTranslation | null>;
  writeTranslation(record: StoredTranslation): Promise<void>;
  readCheckpoint(key: string): Promise<Checkpoint | null>;
  writeCheckpoint(record: Checkpoint): Promise<void>;
  deleteCheckpoint(key: string): Promise<void>;
  /** Removes every stored translation and checkpoint, or those older than `cutoffMs`. */
  clear(cutoffMs?: number): Promise<void>;
}

/** The failure kinds the extension reports to the user, in reporting order. */
export const TRANSLATION_ERROR_CODES = [
  'invalid-key',
  'rate-limit',
  'timeout',
  'refused',
  'bad-request',
  'provider',
] as const;

/** The failure kinds the extension reports to the user. */
export type TranslationErrorCode = (typeof TRANSLATION_ERROR_CODES)[number];

/** The options of a TranslationError: the cause and the provider's retry delay. */
export interface TranslationErrorOptions extends ErrorOptions {
  /** The delay the provider asked for, in milliseconds. */
  readonly retryAfterMs?: number;
}

/** A translation failure with a stable code. */
export class TranslationError extends Error {
  readonly code: TranslationErrorCode;
  /** The delay the provider asked for, in milliseconds, or undefined. */
  readonly retryAfterMs: number | undefined;

  constructor(code: TranslationErrorCode, message: string, options?: TranslationErrorOptions) {
    super(message, options);
    this.name = 'TranslationError';
    this.code = code;
    this.retryAfterMs = options?.retryAfterMs;
  }
}
