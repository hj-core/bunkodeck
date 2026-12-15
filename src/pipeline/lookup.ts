import type { Checkpoint, ModelChoice, StoredTranslation } from '@/domain/types';
import { matchesProviderModel } from './episode-record-key';

/** The result of deciding on a stored translation for an episode. */
export type StoredTranslationDecision =
  | { kind: 'miss' }
  | { kind: 'hit'; record: StoredTranslation; stale: boolean };

/** The stored record and the catalog time of one stored-translation decision. */
export interface StoredTranslationDecisionInput {
  record: StoredTranslation | null;
  /** Epoch milliseconds, or null when the work has no catalog time. */
  catalogTimeMs: number | null;
}

/**
 * Decides the stored translation for its episode whatever the provider, model
 * or catalog, and reports it stale when the catalog is newer than the record.
 * A null catalog time never marks it stale (TR-28). The panel applies Keep
 * when it decides whether to show the hint.
 */
export function decideStoredTranslation({
  record,
  catalogTimeMs,
}: StoredTranslationDecisionInput): StoredTranslationDecision {
  if (record === null) {
    return { kind: 'miss' };
  }
  const stale = catalogTimeMs !== null && catalogTimeMs > record.updatedAtMs;
  return { kind: 'hit', record, stale };
}

/** The checkpoint, the active model and the catalog time of one resume decision. */
export interface CheckpointResumeDecisionInput {
  checkpoint: Checkpoint | null;
  activeModel: ModelChoice | null;
  /** Epoch milliseconds, or null when the work has no catalog time. */
  catalogTimeMs: number | null;
}

/**
 * Decides whether to resume a checkpoint: it returns the checkpoint only when
 * its provider and model match the active model and the catalog is not newer
 * than the checkpoint, and null when it must be discarded. A null catalog time
 * never blocks a resume (TR-26).
 */
export function decideCheckpointResume({
  checkpoint,
  activeModel,
  catalogTimeMs,
}: CheckpointResumeDecisionInput): Checkpoint | null {
  if (checkpoint === null || activeModel === null) {
    return null;
  }
  if (!matchesProviderModel(checkpoint.translatedBy, activeModel)) {
    return null;
  }
  if (catalogTimeMs !== null && catalogTimeMs > checkpoint.updatedAtMs) {
    return null;
  }
  return checkpoint;
}
