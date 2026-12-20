import type { ProviderId } from '@/domain/provider';
import type { SiteId } from '@/domain/site';

/**
 * The two records kept per translated episode: the completed translation, and
 * the checkpoint written after each batch. A checkpoint resumes an interrupted
 * run only when its key, provider and model match and the source is unchanged;
 * it is discarded on a mismatch and deleted on completion or when stored
 * translations are cleared.
 */
export type EpisodeRecordKind = 'translation' | 'checkpoint';

/** The fields that identify one stored record of an episode. */
export interface EpisodeRecordKeyInput {
  kind: EpisodeRecordKind;
  site: SiteId;
  workId: string;
  episodeId: string;
}

/** Derives the storage key of an episode record. */
export function episodeRecordKey({ kind, site, workId, episodeId }: EpisodeRecordKeyInput): string {
  return `${kind}:${site}:${workId}:${episodeId}`;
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
