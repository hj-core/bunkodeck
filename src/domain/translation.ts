import type { ModelChoice, TranslatedItem } from './provider';
import type { EpisodeUrl } from './site';

/** One body paragraph of a shaped episode: its ID and rendered Japanese source text. */
export interface Paragraph {
  /** The episode ID, a separator and the 0-based document index. */
  readonly id: string;
  /** The shaped source text, as the prompt and export render it. */
  readonly text: string;
}

/** The shaped episode title: its reserved item ID and rendered source text. */
export interface EpisodeTitle {
  /** The episode ID and the reserved title suffix (TR-92). */
  readonly id: string;
  /** The rendered Japanese source text, with ruby readings preserved. */
  readonly text: string;
}

/** One translation item: a body paragraph or the episode title (TR-92). */
export type TranslationItem = Paragraph | EpisodeTitle;

/** An episode read from a supported page and shaped into rendered source text. */
export interface Episode extends EpisodeUrl {
  readonly workTitle: string;
  readonly episodeTitle: EpisodeTitle;
  readonly paragraphs: Paragraph[];
  /** The fingerprint of the raw source parts this episode was shaped from (TR-28). */
  readonly sourceFingerprint: string;
}

/** The schema version of the episode records: the translation and the checkpoint. */
export const EPISODE_RECORD_VERSION = 4 as const;

/** The type of the episode records' schema version. */
export type EpisodeRecordVersion = typeof EPISODE_RECORD_VERSION;

/** A completed translation of one episode. */
export interface StoredTranslation extends EpisodeUrl {
  readonly version: EpisodeRecordVersion;
  /** The provider and model that produced the translation. */
  readonly translatedBy: ModelChoice;
  /** The translated title text; empty for a blank source title or a migrated record (TR-26, TR-92). */
  readonly episodeTitle: string;
  readonly paragraphs: TranslatedItem[];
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
export interface EpisodeRecordKeyInput extends EpisodeUrl {
  readonly kind: EpisodeRecordKind;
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
 * @throws A storage failure when the storage operation fails (TR-44).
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
