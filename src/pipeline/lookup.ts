import { type ModelChoice, matchesModelChoice } from '@/domain/provider';
import type { Checkpoint, StoredTranslation } from '@/domain/translation';

/** The result of deciding on a stored translation for an episode. */
export type StoredTranslationDecision =
  | { readonly kind: 'miss' }
  | {
      readonly kind: 'hit';
      readonly storedTranslation: StoredTranslation;
      readonly stale: boolean;
    }
  | { readonly kind: 'corrupt' };

/** The stored record and the page's source fingerprint of one decision. */
export interface StoredTranslationDecisionInput {
  readonly storedTranslation: StoredTranslation | null;
  /** The fingerprint of the page now open, or null when it is unknown. */
  readonly currentSourceFingerprint: string | null;
}

/**
 * Decides the stored translation for its episode whatever the provider, model
 * or catalog, and reports it stale when the source changed. An unknown
 * fingerprint on either side is not stale (TR-28, TR-74).
 */
export function decideStoredTranslation({
  storedTranslation,
  currentSourceFingerprint,
}: StoredTranslationDecisionInput): StoredTranslationDecision {
  if (storedTranslation === null) {
    return { kind: 'miss' };
  }
  const stale =
    storedTranslation.sourceFingerprint !== null &&
    currentSourceFingerprint !== null &&
    storedTranslation.sourceFingerprint !== currentSourceFingerprint;
  return { kind: 'hit', storedTranslation, stale };
}

/** The checkpoint, the active model and the page's source fingerprint of one decision. */
export interface CheckpointResumeDecisionInput {
  readonly checkpoint: Checkpoint | null;
  readonly activeModel: ModelChoice | null;
  /** The fingerprint of the page now open, or null when it is unknown. */
  readonly currentSourceFingerprint: string | null;
}

/**
 * Decides whether to resume a checkpoint: it returns the checkpoint only when
 * its provider and model match the active model and its stored fingerprint
 * matches the page's. An unknown fingerprint on either side is not resumed,
 * and a mismatch discards it (TR-26, TR-72).
 */
export function decideCheckpointResume({
  checkpoint,
  activeModel,
  currentSourceFingerprint,
}: CheckpointResumeDecisionInput): Checkpoint | null {
  if (checkpoint === null || activeModel === null) {
    return null;
  }
  if (!matchesModelChoice(checkpoint.translatedBy, activeModel)) {
    return null;
  }
  if (checkpoint.sourceFingerprint === null || currentSourceFingerprint === null) {
    return null;
  }
  if (checkpoint.sourceFingerprint !== currentSourceFingerprint) {
    return null;
  }
  return checkpoint;
}
