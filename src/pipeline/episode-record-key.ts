import type { ProviderId } from '@/domain/types';

/**
 * The two records kept per translated episode: the completed translation, and
 * the checkpoint written after each batch. A checkpoint resumes an interrupted
 * run only when its key, provider and model match; it is discarded on a
 * mismatch and deleted on completion or when stored translations are cleared.
 */
export type EpisodeRecordKind = 'translation' | 'checkpoint';

/** The fields that identify one stored record of an episode. */
export interface EpisodeRecordKeyInput {
  kind: EpisodeRecordKind;
  workId: string;
  episodeId: string;
  catalogHash: string;
}

/** Derives the storage key of an episode record. */
export function episodeRecordKey({
  kind,
  workId,
  episodeId,
  catalogHash,
}: EpisodeRecordKeyInput): string {
  return `${kind}:${workId}:${episodeId}:${catalogHash}`;
}

/** The provider fields that a stored translation must match. */
export interface ProviderModel {
  provider: ProviderId;
  model: string;
}

/** Returns whether two records use the same provider and model. */
export function matchesProviderModel(left: ProviderModel, right: ProviderModel): boolean {
  return left.provider === right.provider && left.model === right.model;
}
