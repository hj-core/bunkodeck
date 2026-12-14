import type { ProviderId } from '@/domain/types';

/**
 * The two records kept per translated episode: the completed translation, and
 * the checkpoint written after each batch. A checkpoint resumes an interrupted
 * run only when its key, provider and model match and the catalog is not
 * newer; it is discarded on a mismatch and deleted on completion or when
 * stored translations are cleared.
 */
export type EpisodeRecordKind = 'translation' | 'checkpoint';

/** The fields that identify one stored record of an episode. */
export interface EpisodeRecordKeyInput {
  kind: EpisodeRecordKind;
  workId: string;
  episodeId: string;
}

/** Derives the storage key of an episode record. */
export function episodeRecordKey({ kind, workId, episodeId }: EpisodeRecordKeyInput): string {
  return `${kind}:${workId}:${episodeId}`;
}

/** The storage-key prefix of one record kind. */
export function episodeRecordPrefix(kind: EpisodeRecordKind): string {
  return `${kind}:`;
}

/** The provider fields that a checkpoint must match. */
export interface ProviderModel {
  provider: ProviderId;
  model: string;
}

/** Returns whether two records use the same provider and model. */
export function matchesProviderModel(left: ProviderModel, right: ProviderModel): boolean {
  return left.provider === right.provider && left.model === right.model;
}
