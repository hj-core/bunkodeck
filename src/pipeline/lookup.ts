import type { Checkpoint, ModelChoice, StoredTranslation } from '@/domain/types';
import { matchesProviderModel } from './episode-record-key';

/** The result of deciding on a stored translation for an episode. */
export type StoredTranslationDecision =
  | { kind: 'miss' }
  | { kind: 'hit'; record: StoredTranslation; stale: boolean };

/** The stored record and the page's source fingerprint of one decision. */
export interface StoredTranslationDecisionInput {
  record: StoredTranslation | null;
  /** The fingerprint of the page now open, or null when it is unknown. */
  sourceFingerprint: string | null;
}

/**
 * Decides the stored translation for its episode whatever the provider, model
 * or catalog, and reports it stale when the source changed. An unknown
 * fingerprint on either side is not stale (TR-28). The panel applies Keep
 * when it decides whether to show the hint.
 */
export function decideStoredTranslation({
  record,
  sourceFingerprint,
}: StoredTranslationDecisionInput): StoredTranslationDecision {
  if (record === null) {
    return { kind: 'miss' };
  }
  const stale =
    record.sourceFingerprint !== null &&
    sourceFingerprint !== null &&
    record.sourceFingerprint !== sourceFingerprint;
  return { kind: 'hit', record, stale };
}

/** The checkpoint, the active model and the page's source fingerprint of one decision. */
export interface CheckpointResumeDecisionInput {
  checkpoint: Checkpoint | null;
  activeModel: ModelChoice | null;
  /** The fingerprint of the page now open, or null when it is unknown. */
  sourceFingerprint: string | null;
}

/**
 * Decides whether to resume a checkpoint: it returns the checkpoint only when
 * its provider and model match the active model and its stored fingerprint
 * matches the page's. An unknown fingerprint on either side is not resumed,
 * and a mismatch discards it (TR-26).
 */
export function decideCheckpointResume({
  checkpoint,
  activeModel,
  sourceFingerprint,
}: CheckpointResumeDecisionInput): Checkpoint | null {
  if (checkpoint === null || activeModel === null) {
    return null;
  }
  if (!matchesProviderModel(checkpoint.translatedBy, activeModel)) {
    return null;
  }
  if (checkpoint.sourceFingerprint === null || sourceFingerprint === null) {
    return null;
  }
  if (checkpoint.sourceFingerprint !== sourceFingerprint) {
    return null;
  }
  return checkpoint;
}
