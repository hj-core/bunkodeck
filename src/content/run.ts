import { type Catalog, type CatalogStore, effectiveStyle, newCatalog } from '@/domain/catalog';
import type { ModelChoice } from '@/domain/provider';
import type { SiteId } from '@/domain/site';
import type { StorageFailure } from '@/domain/storage';
import {
  type Episode,
  type EpisodeStore,
  episodeRecordKey,
  type TranslatedParagraph,
  type TranslationErrorCode,
} from '@/domain/translation';
import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
import { contextBefore, splitBatches, type TranslationBatch } from '@/pipeline/batch';
import type { StoredTranslationDecision } from '@/pipeline/lookup';
import { buildPrompt } from '@/pipeline/prompt';
import { sourceFingerprint as computeSourceFingerprint } from '@/pipeline/source-fingerprint';
import {
  type BatchControl,
  isAborted,
  reportFailure,
  translateBatchWithFollowUp,
} from './run-batch';
import {
  resumeFromCheckpoint,
  showStored,
  storedDecision,
  storedEpisodeRecord,
} from './run-records';

/** Whether a run translates or refreshes the stored translation (FR-CACHE-04). */
export type RunMode = 'run' | 'refresh';

/** What one run reports to the in-page view; it is not the session state. */
export interface RunView {
  /** Injects one translated paragraph; it may repeat for a resumed paragraph, so the view injects by ID. */
  showParagraph(translation: TranslatedParagraph): void;
  /** Shows the translated count out of the total. */
  showProgress(done: number, total: number): void;
  /** Marks one paragraph the provider refused. */
  showRefused(id: string): void;
  /** Shows the hint that the stored translation came from an earlier source. */
  showStale(): void;
  /** Shows the error of a failed run. */
  showError(code: TranslationErrorCode): void;
  /** Shows a storage failure of the run. */
  showStorageError(failure: StorageFailure): void;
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
  /** The default translation style of the settings, or null (FR-CAT-06). */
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
 * decision so the caller can set the badge (TR-28).
 */
export async function injectStored(
  episode: Episode,
  deps: StoredDeps,
): Promise<StoredTranslationDecision> {
  const sourceFingerprint = computeSourceFingerprint(episode);
  const key = episodeRecordKey({
    kind: 'translation',
    site: episode.site,
    workId: episode.workId,
    episodeId: episode.episodeId,
  });
  const decision = await storedDecision(deps.episodes, key, sourceFingerprint);
  showStored(deps.view, decision);
  if (decision.kind === 'hit') {
    deps.view.showProgress(decision.storedTranslation.paragraphs.length, episode.paragraphs.length);
  }
  return decision;
}

/** The state one run carries between batches. */
interface EpisodeRun {
  episode: Episode;
  catalog: Catalog;
  model: ModelChoice;
  sourceFingerprint: string;
  /** The leading translated paragraphs, in episode order. */
  translated: TranslatedParagraph[];
}

/**
 * Translates one batch and reports it. It returns stop after a cancel, a
 * provider error, an incomplete batch or a refusal, and complete otherwise.
 */
async function runBatch(
  deps: RunDeps,
  state: EpisodeRun,
  batch: TranslationBatch,
  requestId: string,
): Promise<BatchControl> {
  const prompt = buildPrompt({
    catalog: state.catalog,
    context: batch.context,
    paragraphs: batch.paragraphs,
  });
  const outcome = await translateBatchWithFollowUp(deps, requestId, state.model, batch.paragraphs, [
    { role: 'user', content: prompt },
  ]);
  if (outcome.kind !== 'complete') {
    reportFailure(outcome, batch.paragraphs, deps.view);
    return 'stop';
  }
  for (const translation of outcome.translations) {
    state.translated.push(translation);
    deps.view.showParagraph(translation);
  }
  deps.view.showProgress(state.translated.length, state.episode.paragraphs.length);
  return 'complete';
}

/**
 * Runs one episode: a stored hit is injected, a checkpoint is resumed, and the
 * remaining paragraphs are translated batch by batch, checkpointed after each
 * one and stored when the run completes (TR-08, TR-26, TR-28, TR-43).
 * @throws {StorageError} when a store fails; the caller reports it (TR-44).
 */
export async function runEpisode(episode: Episode, deps: RunDeps): Promise<void> {
  const sourceFingerprint = computeSourceFingerprint(episode);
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

  if (deps.mode !== 'refresh') {
    const decision = await storedDecision(deps.episodes, translationKey, sourceFingerprint);
    showStored(deps.view, decision);
    if (decision.kind === 'hit') {
      deps.view.showProgress(
        decision.storedTranslation.paragraphs.length,
        episode.paragraphs.length,
      );
      return;
    }
  }

  const catalogRecord = await deps.catalogs.read(episode.site, episode.workId);
  const baseCatalog = catalogRecord ?? emptyCatalog(episode.site, episode.workId);
  // A catalog with no style inherits the default, which may be null (FR-CAT-06).
  const catalog: Catalog = {
    ...baseCatalog,
    style: effectiveStyle(baseCatalog.style, deps.defaultStyle),
  };
  const translated =
    deps.mode === 'refresh'
      ? []
      : await resumeFromCheckpoint(
          deps,
          episode,
          checkpointKey,
          deps.activeModel,
          sourceFingerprint,
        );

  const state: EpisodeRun = {
    episode,
    catalog,
    model: deps.activeModel,
    sourceFingerprint,
    translated,
  };
  const total = episode.paragraphs.length;
  deps.view.showProgress(translated.length, total);
  const runToken = deps.newRunToken?.() ?? crypto.randomUUID();
  // The translated list is a prefix, so the remaining paragraphs are the episode's suffix.
  const remaining = episode.paragraphs.slice(translated.length);
  const batches = splitBatches(remaining);
  const firstBatch = batches[0];
  if (firstBatch !== undefined) {
    batches[0] = {
      ...firstBatch,
      context: contextBefore(episode.paragraphs, translated.length),
    };
  }
  for (const [index, batch] of batches.entries()) {
    if (isAborted(deps.signal)) {
      return;
    }
    const control = await runBatch(deps, state, batch, `${runToken}:${index}`);
    if (control === 'stop') {
      return;
    }
    if (control === 'complete') {
      await deps.episodes.writeCheckpoint(
        storedEpisodeRecord(
          state.episode,
          state.sourceFingerprint,
          state.translated,
          state.model,
          deps.now(),
        ),
      );
    }
  }
  if (isAborted(deps.signal) || translated.length < total) {
    return;
  }
  await deps.episodes.writeTranslation(
    storedEpisodeRecord(episode, sourceFingerprint, translated, deps.activeModel, deps.now()),
  );
  await deps.episodes.deleteCheckpoint(checkpointKey);
}
