import type { ModelChoice, TranslatedItem } from '@/domain/provider';
import { isBlankText } from '@/domain/text';
import {
  EPISODE_RECORD_VERSION,
  type Episode,
  type EpisodeStore,
  episodeParagraphs,
  type StoredTranslation,
} from '@/domain/translation';
import {
  decideCheckpointResume,
  decideStoredTranslation,
  type StoredTranslationDecision,
} from '@/pipeline/lookup';

/** What a stored decision shows in the in-page view. */
export interface StoredView {
  showTranslation(translation: TranslatedItem): void;
  showStale(): void;
}

/** The total translation units of an episode: its title and all section paragraphs (TR-139). */
export function translationUnitCount(episode: Episode): number {
  return episodeParagraphs(episode).length + 1;
}

/** The accepted title translation, or null when the stored title is missing (TR-28, TR-92). */
export interface StoredTitleTranslation {
  readonly accepted: boolean;
  readonly translation: TranslatedItem | null;
}

/**
 * Interprets a stored translated title against the current source title: an
 * empty stored title is valid when the source title is blank and missing when
 * it is nonblank; a blank source accepts any stored title as an empty shown
 * translation with the title unit counted as done (TR-28, TR-48, TR-139).
 */
export function storedTitleTranslation(
  episode: Episode,
  storedTitle: string,
): StoredTitleTranslation {
  const id = episode.episodeTitle.id;
  if (isBlankText(episode.episodeTitle.text)) {
    return { accepted: true, translation: { id, text: '' } };
  }
  if (isBlankText(storedTitle)) {
    return { accepted: false, translation: null };
  }
  return { accepted: true, translation: { id, text: storedTitle } };
}

/** One episode record, complete or partial, with the fields the run knows. */
export function storedEpisodeRecord(
  episode: Episode,
  sourceFingerprint: string,
  episodeTitle: string,
  paragraphs: TranslatedItem[],
  model: ModelChoice,
  now: number,
): StoredTranslation {
  return {
    version: EPISODE_RECORD_VERSION,
    site: episode.site,
    workId: episode.workId,
    episodeId: episode.episodeId,
    translatedBy: model,
    episodeTitle,
    paragraphs,
    sourceFingerprint,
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
  paragraphs: TranslatedItem[],
): TranslatedItem[] {
  const currentIds = new Set(episodeParagraphs(episode).map((paragraph) => paragraph.id));
  return paragraphs.filter((paragraph) => currentIds.has(paragraph.id));
}

/** Shows a stored translation filtered to the episode, its title and the stale hint; returns the shown unit count. */
export function showStored(
  view: StoredView,
  decision: StoredTranslationDecision,
  episode: Episode,
): number {
  if (decision.kind !== 'hit') {
    return 0;
  }
  const title = storedTitleTranslation(episode, decision.storedTranslation.episodeTitle);
  if (title.translation !== null) {
    view.showTranslation(title.translation);
  }
  const paragraphs = storedParagraphsForEpisode(episode, decision.storedTranslation.paragraphs);
  for (const translation of paragraphs) {
    view.showTranslation(translation);
  }
  if (decision.stale) {
    view.showStale();
  }
  return paragraphs.length + (title.accepted ? 1 : 0);
}

/** What a checkpoint resume needs. */
export interface ResumeDeps {
  episodes: EpisodeStore;
  view: StoredView;
}

/** What a resumed checkpoint already holds: the accepted title and body prefix (TR-71, TR-72, TR-92). */
export interface ResumedTranslation {
  /** The accepted title translation, or null when the checkpoint's title is missing. */
  readonly title: TranslatedItem | null;
  readonly paragraphs: TranslatedItem[];
}

/**
 * The translated title and prefix a matching checkpoint already holds,
 * injected again after a reload. A checkpoint that is not a prefix of the
 * episode is truncated to one (TR-26, TR-71, TR-92). A checkpoint without an
 * accepted title resumes no paragraph prefix, so the leading prefix always
 * starts with the title (TR-72).
 */
export async function resumeFromCheckpoint(
  deps: ResumeDeps,
  episode: Episode,
  key: string,
  model: ModelChoice,
  sourceFingerprint: string,
): Promise<ResumedTranslation> {
  const checkpoint = await deps.episodes.readCheckpoint(key);
  const resumedCheckpoint = decideCheckpointResume({
    checkpoint,
    activeModel: model,
    currentSourceFingerprint: sourceFingerprint,
  });
  if (resumedCheckpoint === null) {
    return { title: null, paragraphs: [] };
  }
  const title = storedTitleTranslation(episode, resumedCheckpoint.episodeTitle).translation;
  if (title === null) {
    return { title: null, paragraphs: [] };
  }
  deps.view.showTranslation(title);
  const byId = new Map(
    resumedCheckpoint.paragraphs.map((translation) => [translation.id, translation]),
  );
  const translated: TranslatedItem[] = [];
  for (const paragraph of episodeParagraphs(episode)) {
    const translation = byId.get(paragraph.id);
    if (translation === undefined) {
      break;
    }
    translated.push(translation);
    deps.view.showTranslation(translation);
  }
  return { title, paragraphs: translated };
}
