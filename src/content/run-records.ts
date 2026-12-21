import type { ModelChoice } from '@/domain/provider';
import {
  EPISODE_RECORD_VERSION,
  type Episode,
  type EpisodeStore,
  type StoredTranslation,
  type TranslatedParagraph,
} from '@/domain/translation';
import {
  decideCheckpointResume,
  decideStoredTranslation,
  type StoredTranslationDecision,
} from '@/pipeline/lookup';

/** What a stored decision shows in the in-page view. */
export interface StoredView {
  showParagraph(translation: TranslatedParagraph): void;
  showStale(): void;
}

/** One episode record, complete or partial, with the fields the run knows. */
export function storedEpisodeRecord(
  episode: Episode,
  sourceFingerprint: string,
  paragraphs: TranslatedParagraph[],
  model: ModelChoice,
  now: number,
): StoredTranslation {
  return {
    version: EPISODE_RECORD_VERSION,
    site: episode.site,
    workId: episode.workId,
    episodeId: episode.episodeId,
    sourceFingerprint,
    paragraphs,
    translatedBy: model,
    updatedAtMs: now,
  };
}

/** Reads and decides the stored translation of one key, without showing it. */
export async function storedDecision(
  episodes: EpisodeStore,
  key: string,
  sourceFingerprint: string,
): Promise<StoredTranslationDecision> {
  const record = await episodes.readTranslation(key);
  return decideStoredTranslation({
    storedTranslation: record,
    currentSourceFingerprint: sourceFingerprint,
  });
}

/** Shows a stored translation and its stale hint, if there is one. */
export function showStored(view: StoredView, decision: StoredTranslationDecision): void {
  if (decision.kind === 'miss') {
    return;
  }
  for (const translation of decision.storedTranslation.paragraphs) {
    view.showParagraph(translation);
  }
  if (decision.stale) {
    view.showStale();
  }
}

/** What a checkpoint resume needs. */
export interface ResumeDeps {
  episodes: EpisodeStore;
  view: StoredView;
}

/** The paragraphs a matching checkpoint already holds, injected again after a reload. */
export async function resumeFromCheckpoint(
  deps: ResumeDeps,
  key: string,
  model: ModelChoice,
  sourceFingerprint: string,
): Promise<Map<string, TranslatedParagraph>> {
  const checkpoint = await deps.episodes.readCheckpoint(key);
  const resumedCheckpoint = decideCheckpointResume({
    checkpoint,
    activeModel: model,
    currentSourceFingerprint: sourceFingerprint,
  });
  const translated = new Map<string, TranslatedParagraph>();
  for (const translation of resumedCheckpoint?.paragraphs ?? []) {
    translated.set(translation.id, translation);
    deps.view.showParagraph(translation);
  }
  return translated;
}
