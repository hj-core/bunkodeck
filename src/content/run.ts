import { type Catalog, type CatalogStore, effectiveStyle, newCatalog } from '@/domain/catalog';
import { type Failure, StorageError } from '@/domain/failure';
import type { ModelChoice, TranslatedParagraph } from '@/domain/provider';
import type { SiteId } from '@/domain/site';
import { type Episode, type EpisodeStore, episodeRecordKey } from '@/domain/translation';
import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
import { contextBefore, splitBatches, type TranslationBatch } from '@/pipeline/batch';
import type { StoredTranslationDecision } from '@/pipeline/lookup';
import { buildPrompt } from '@/pipeline/prompt';
import {
  type BatchDeps,
  type BatchOutcome,
  isAborted,
  reportFailure,
  translateBatchWithFollowUp,
} from './run-batch';
import {
  resumeFromCheckpoint,
  showStored,
  storedDecision,
  storedEpisodeRecord,
  translationUnitCount,
} from './run-records';

/** Whether a run translates or refreshes the stored translation (FR-CACHE-04). */
export type RunMode = 'run' | 'refresh';

/** What one run reports to the in-page view; it is not the session state. */
export interface RunView {
  /** Injects one translated item; it may repeat for a resumed item, so the view injects by ID. */
  showTranslation(translation: TranslatedParagraph): void;
  /** Shows the translated count out of the total. */
  showProgress(done: number, total: number): void;
  /** Marks one translated item the provider refused. */
  showRefused(id: string): void;
  /** Shows the hint that the stored translation came from an earlier source. */
  showStale(): void;
  /** Shows the failure of a failed run (TR-54). */
  showFailure(failure: Failure): void;
}

/** What a run needs from the outside. */
export interface RunDeps {
  catalogs: CatalogStore;
  episodes: EpisodeStore;
  /** Sends one request to the service worker. */
  send: (request: WorkerRequest) => Promise<WorkerReply>;
  view: RunView;
  /** The model of this tab, which the session owns (TR-21). */
  activeModel: ModelChoice;
  /** The default translation style of the settings, or null (FR-CAT-06, FR-CAT-09). */
  defaultStyle: string | null;
  /** Whether this run refreshes the stored translation with the current catalog and model (FR-CACHE-04). */
  mode: RunMode;
  /** Stops the run between batches. */
  signal?: AbortSignal;
  /** The epoch-millisecond clock, injected for tests. */
  now: () => number;
  /** The token that makes one run's request IDs unique, a UUID by default (TR-07). */
  newRunToken?: () => string;
}

/** The catalog used when a work has none. */
function emptyCatalog(site: SiteId, workId: string): Catalog {
  return newCatalog(site, workId, '', 0);
}

/** What a stored-translation injection needs. */
export interface StoredDeps {
  episodes: EpisodeStore;
  view: RunView;
}

/**
 * Injects the stored translation of an episode on load, if any, and returns the
 * decision so the caller can set the badge (TR-28, TR-74).
 */
export async function injectStored(
  episode: Episode,
  deps: StoredDeps,
): Promise<StoredTranslationDecision> {
  const sourceFingerprint = episode.sourceFingerprint;
  const key = episodeRecordKey({
    kind: 'translation',
    site: episode.site,
    workId: episode.workId,
    episodeId: episode.episodeId,
  });
  const decision = await storedDecision(deps.episodes, key, sourceFingerprint);
  const shown = showStored(deps.view, decision, episode);
  if (decision.kind === 'hit') {
    deps.view.showProgress(shown, translationUnitCount(episode));
  }
  return decision;
}

/** Runs one batch and returns its outcome (TR-17, TR-18, TR-43). */
async function runBatch(
  batchDeps: BatchDeps,
  catalog: Catalog,
  model: ModelChoice,
  batch: TranslationBatch,
  requestId: string,
): Promise<BatchOutcome> {
  const prompt = buildPrompt({
    catalog,
    context: batch.context,
    paragraphs: batch.paragraphs,
  });
  return translateBatchWithFollowUp(batchDeps, requestId, model, batch.paragraphs, [
    { role: 'user', content: prompt },
  ]);
}

/** The failure of one run storage operation, mapped to its operation concept (TR-54, TR-88). */
function runStorageFailure(
  error: StorageError,
  operation: 'catalog' | 'episode-record',
  episode: Episode,
): Failure {
  if (operation === 'catalog') {
    return {
      concept: 'catalog',
      subject: { site: episode.site, workId: episode.workId },
      cause: error.failure,
    };
  }
  return { concept: 'episode-record', cause: error.failure };
}

/** One settled batch task of the window. */
type FinishedBatch =
  | { readonly index: number; readonly outcome: BatchOutcome }
  | { readonly index: number; readonly error: unknown };

/**
 * Runs one episode: a stored hit is injected, a checkpoint is resumed, and the
 * remaining paragraphs are translated through the ordered two-batch window
 * (TR-08, TR-26, TR-28, TR-43, TR-71, TR-72, TR-73, TR-74, TR-83). Out-of-order results are buffered; a
 * checkpoint is written only when the leading prefix advances, outside refresh and before completion.
 * Storage failures are reported through the view; non-storage errors are thrown (TR-44, TR-54).
 */
export async function runEpisode(episode: Episode, deps: RunDeps): Promise<boolean> {
  const sourceFingerprint = episode.sourceFingerprint;
  const translationKey = episodeRecordKey({
    kind: 'translation',
    site: episode.site,
    workId: episode.workId,
    episodeId: episode.episodeId,
  });
  const checkpointKey = episodeRecordKey({
    kind: 'checkpoint',
    site: episode.site,
    workId: episode.workId,
    episodeId: episode.episodeId,
  });

  const total = translationUnitCount(episode);
  if (deps.mode !== 'refresh') {
    let decision: StoredTranslationDecision;
    try {
      decision = await storedDecision(deps.episodes, translationKey, sourceFingerprint);
    } catch (error) {
      if (!(error instanceof StorageError)) {
        throw error;
      }
      deps.view.showFailure(runStorageFailure(error, 'episode-record', episode));
      if (error.code !== 'corrupt') {
        return false;
      }
      decision = { kind: 'miss' };
    }
    const shown = showStored(deps.view, decision, episode);
    if (decision.kind === 'hit') {
      deps.view.showProgress(shown, total);
      return false;
    }
  }

  let catalogRecord: Catalog | null;
  try {
    catalogRecord = await deps.catalogs.read(episode.site, episode.workId);
  } catch (error) {
    if (error instanceof StorageError) {
      deps.view.showFailure(runStorageFailure(error, 'catalog', episode));
      return false;
    }
    throw error;
  }
  const baseCatalog = catalogRecord ?? emptyCatalog(episode.site, episode.workId);
  // A catalog with no style inherits the default, which may be null (FR-CAT-09).
  const catalog: Catalog = {
    ...baseCatalog,
    style: effectiveStyle(baseCatalog.style, deps.defaultStyle),
  };
  let titleTranslation: TranslatedParagraph | null = null;
  let translated: TranslatedParagraph[] = [];
  if (deps.mode !== 'refresh') {
    try {
      const resumed = await resumeFromCheckpoint(
        deps,
        episode,
        checkpointKey,
        deps.activeModel,
        sourceFingerprint,
      );
      titleTranslation = resumed.title;
      translated = resumed.paragraphs;
    } catch (error) {
      if (!(error instanceof StorageError)) {
        throw error;
      }
      deps.view.showFailure(runStorageFailure(error, 'episode-record', episode));
      if (error.code !== 'corrupt') {
        return false;
      }
      titleTranslation = null;
      translated = [];
    }
  }

  deps.view.showProgress((titleTranslation === null ? 0 : 1) + translated.length, total);
  const runToken = deps.newRunToken?.() ?? crypto.randomUUID();
  // The translated list is a prefix, so the remaining paragraphs are the episode's suffix.
  const remaining = episode.paragraphs.slice(translated.length);
  const batches = splitBatches(remaining);
  const firstBatch = batches[0];
  if (titleTranslation === null) {
    if (firstBatch === undefined) {
      batches.push({ paragraphs: [episode.episodeTitle], context: [] });
    } else {
      batches[0] = {
        ...firstBatch,
        paragraphs: [episode.episodeTitle, ...firstBatch.paragraphs],
        context: contextBefore(episode.paragraphs, translated.length),
      };
    }
  } else if (firstBatch !== undefined) {
    batches[0] = {
      ...firstBatch,
      context: contextBefore(episode.paragraphs, translated.length),
    };
  }

  const stopController = new AbortController();
  let stopped = false;
  const stop = (): void => {
    if (!stopped) {
      stopped = true;
      stopController.abort();
    }
  };
  const onExternalAbort = (): void => stop();
  if (isAborted(deps.signal)) {
    stop();
  } else {
    deps.signal?.addEventListener('abort', onExternalAbort, { once: true });
  }

  const active = new Map<number, Promise<FinishedBatch>>();
  const completed = new Map<number, TranslatedParagraph[]>();
  let nextIndex = 0;
  let gap = 0;
  let shown = (titleTranslation === null ? 0 : 1) + translated.length;

  /** Waits for the cancelled tasks still running to settle (TR-43). */
  async function drainActive(): Promise<void> {
    while (active.size > 0) {
      const finished = await Promise.race(active.values());
      active.delete(finished.index);
    }
  }

  try {
    for (;;) {
      if (!stopped) {
        while (active.size < 2 && nextIndex < batches.length && nextIndex <= gap + 1) {
          const index = nextIndex;
          nextIndex += 1;
          const batch = batches[index];
          if (batch === undefined) {
            break;
          }
          const requestId = `${runToken}:${index}`;
          const task = runBatch(
            { send: deps.send, signal: stopController.signal },
            catalog,
            deps.activeModel,
            batch,
            requestId,
          ).then(
            (outcome): FinishedBatch => ({ index, outcome }),
            (error: unknown): FinishedBatch => ({ index, error }),
          );
          active.set(index, task);
        }
      }
      if (active.size === 0) {
        break;
      }
      const finished = await Promise.race(active.values());
      active.delete(finished.index);
      if (stopped) {
        continue;
      }
      if ('error' in finished) {
        stop();
        await drainActive();
        throw finished.error;
      }
      const { index, outcome } = finished;
      if (outcome.kind === 'complete') {
        for (const translation of outcome.translations) {
          deps.view.showTranslation(translation);
        }
        const acceptedTitle = outcome.translations.find(
          (translation) => translation.id === episode.episodeTitle.id,
        );
        if (acceptedTitle !== undefined) {
          titleTranslation = acceptedTitle;
        }
        const bodyTranslations = outcome.translations.filter(
          (translation) => translation.id !== episode.episodeTitle.id,
        );
        completed.set(index, bodyTranslations);
        shown += outcome.translations.length;
        deps.view.showProgress(shown, total);
        let advanced = false;
        while (completed.has(gap)) {
          const batchTranslations = completed.get(gap);
          completed.delete(gap);
          if (batchTranslations !== undefined) {
            translated.push(...batchTranslations);
          }
          gap += 1;
          advanced = true;
        }
        if (
          advanced &&
          deps.mode !== 'refresh' &&
          titleTranslation !== null &&
          translated.length < episode.paragraphs.length
        ) {
          const checkpointTitle = titleTranslation.text;
          try {
            await deps.episodes.writeCheckpoint(
              storedEpisodeRecord(
                episode,
                sourceFingerprint,
                checkpointTitle,
                [...translated],
                deps.activeModel,
                deps.now(),
              ),
            );
          } catch (error) {
            stop();
            await drainActive();
            if (error instanceof StorageError) {
              deps.view.showFailure(runStorageFailure(error, 'episode-record', episode));
              return false;
            }
            throw error;
          }
        }
      } else if (outcome.kind === 'cancelled') {
        stop();
      } else {
        const batch = batches[index];
        if (batch !== undefined) {
          reportFailure(outcome, batch.paragraphs, deps.view);
        }
        stop();
      }
    }
  } finally {
    deps.signal?.removeEventListener('abort', onExternalAbort);
  }

  if (
    stopped ||
    isAborted(deps.signal) ||
    titleTranslation === null ||
    translated.length < episode.paragraphs.length
  ) {
    return false;
  }
  const titleText = titleTranslation.text;
  let stored = false;
  try {
    await deps.episodes.writeTranslation(
      storedEpisodeRecord(
        episode,
        sourceFingerprint,
        titleText,
        [...translated],
        deps.activeModel,
        deps.now(),
      ),
    );
    stored = true;
    await deps.episodes.deleteCheckpoint(checkpointKey);
    return stored;
  } catch (error) {
    if (error instanceof StorageError) {
      deps.view.showFailure(runStorageFailure(error, 'episode-record', episode));
      return stored;
    }
    throw error;
  }
}
