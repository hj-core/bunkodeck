import type { ModelChoice, TranslatedParagraph } from '@/domain/provider';
import {
  EPISODE_RECORD_VERSION,
  type Episode,
  type EpisodeStore,
  type StoredTranslation,
} from '@/domain/translation';
import {
  decideCheckpointResume,
  decideStoredTranslation,
  type StoredTranslationDecision,
} from '@/pipeline/lookup';

/** What a stored decision shows in the in-page view. */
export interface StoredView {
  showTranslation(translation: TranslatedParagraph): void;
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

/** The stored paragraphs whose IDs exist in the current episode (TR-28, FR-TRANS-04). */
export function storedParagraphsForEpisode(
  episode: Episode,
  paragraphs: TranslatedParagraph[],
): TranslatedParagraph[] {
  const currentIds = new Set(episode.paragraphs.map((paragraph) => paragraph.id));
  return paragraphs.filter((paragraph) => currentIds.has(paragraph.id));
}

/** Shows a stored translation filtered to the episode and its stale hint; returns the shown count. */
export function showStored(
  view: StoredView,
  decision: StoredTranslationDecision,
  episode: Episode,
): number {
  if (decision.kind !== 'hit') {
    return 0;
  }
  const paragraphs = storedParagraphsForEpisode(episode, decision.storedTranslation.paragraphs);
  for (const translation of paragraphs) {
    view.showTranslation(translation);
  }
  if (decision.stale) {
    view.showStale();
  }
  return paragraphs.length;
}

/** What a checkpoint resume needs. */
export interface ResumeDeps {
  episodes: EpisodeStore;
  view: StoredView;
}

/**
 * The translated prefix a matching checkpoint already holds, injected again
 * after a reload. A checkpoint that is not a prefix of the episode is
 * truncated to one (TR-26, TR-71).
 */
export async function resumeFromCheckpoint(
  deps: ResumeDeps,
  episode: Episode,
  key: string,
  model: ModelChoice,
  sourceFingerprint: string,
): Promise<TranslatedParagraph[]> {
  const checkpoint = await deps.episodes.readCheckpoint(key);
  const resumedCheckpoint = decideCheckpointResume({
    checkpoint,
    activeModel: model,
    currentSourceFingerprint: sourceFingerprint,
  });
  const byId = new Map(
    (resumedCheckpoint?.paragraphs ?? []).map((translation) => [translation.id, translation]),
  );
  const translated: TranslatedParagraph[] = [];
  for (const paragraph of episode.paragraphs) {
    const translation = byId.get(paragraph.id);
    if (translation === undefined) {
      break;
    }
    translated.push(translation);
    deps.view.showTranslation(translation);
  }
  return translated;
}
