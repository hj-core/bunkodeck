import { type Catalog, type CatalogStore, effectiveStyle, newCatalog } from '@/domain/catalog';
import type { ModelChoice, ProviderMessage } from '@/domain/provider';
import type { SiteId } from '@/domain/site';
import type { StorageFailure } from '@/domain/storage';
import {
  EPISODE_RECORD_VERSION,
  type Episode,
  type EpisodeStore,
  type Paragraph,
  type StoredTranslation,
  type TranslatedParagraph,
  type TranslationErrorCode,
} from '@/domain/translation';
import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
import { batchUnits, precedingWithin, type TranslationUnit } from '@/pipeline/batch';
import { episodeRecordKey } from '@/pipeline/episode-record-key';
import {
  decideCheckpointResume,
  decideStoredTranslation,
  type StoredTranslationDecision,
} from '@/pipeline/lookup';
import { buildPrompt, followUpMissing } from '@/pipeline/prompt';
import { sourceFingerprint } from '@/pipeline/source-fingerprint';
import { validateReply } from '@/pipeline/validate';

/** What a run shows the in-page view. */
export interface RunView {
  /** Injects one translated paragraph; it may repeat for a resumed paragraph, so the view injects by ID. */
  showParagraph(translation: TranslatedParagraph): void;
  /** Shows the translated count out of the total. */
  showProgress(done: number, total: number): void;
  /** Marks one paragraph the provider refused. */
  showRefused(id: string): void;
  /** Shows the hint that the stored translation came from an earlier source. */
  showStale(record: StoredTranslation): void;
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
  /** Re-runs the episode with the current catalog and model (FR-CACHE-04). */
  refresh?: boolean;
  /** Stops the run between batches. */
  signal?: AbortSignal;
  /** The epoch-millisecond clock, injected for tests. */
  now: () => number;
}

/** Returns whether the run was cancelled; a call, so a narrowing does not stick. */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/** The catalog used when a work has none or the session disabled it. */
function emptyCatalog(site: SiteId, workId: string): Catalog {
  return newCatalog(site, workId, '', 0);
}

/** One episode record, complete or partial, with the fields the run knows. */
function episodeRecord(
  episode: Episode,
  fingerprint: string,
  paragraphs: TranslatedParagraph[],
  model: ModelChoice,
  now: number,
): StoredTranslation {
  return {
    version: EPISODE_RECORD_VERSION,
    site: episode.site,
    workId: episode.workId,
    episodeId: episode.episodeId,
    sourceFingerprint: fingerprint,
    paragraphs,
    translatedBy: model,
    updatedAtMs: now,
  };
}

/**
 * Sends one request and returns its batch reply, a provider failure reply, or
 * null when the run was cancelled. An abort sends a cancel for the request.
 */
async function sendBatch(
  deps: RunDeps,
  requestId: string,
  model: ModelChoice,
  messages: ProviderMessage[],
): Promise<Extract<WorkerReply, { type: 'batch' | 'batchError' | 'storageError' }> | null> {
  if (isAborted(deps.signal)) {
    return null;
  }
  const cancel = (): void => {
    deps.send({ type: 'cancel', requestId }).catch(() => undefined);
  };
  deps.signal?.addEventListener('abort', cancel, { once: true });
  try {
    const reply = await deps.send({ type: 'translateBatch', requestId, model, messages });
    if (isAborted(deps.signal)) {
      return null;
    }
    return reply.type === 'batch' || reply.type === 'batchError' || reply.type === 'storageError'
      ? reply
      : null;
  } catch {
    if (isAborted(deps.signal)) {
      return null;
    }
    return { type: 'batchError', requestId, code: 'provider', message: 'translation failed' };
  } finally {
    deps.signal?.removeEventListener('abort', cancel);
  }
}

/** The outcome of one batch, follow-up included. */
type BatchOutcome =
  | { kind: 'ok'; translations: TranslatedParagraph[] }
  | { kind: 'refused' }
  | { kind: 'error'; code: TranslationErrorCode }
  | { kind: 'storage'; failure: StorageFailure }
  | { kind: 'cancelled' };

/**
 * Translates one batch and, when IDs are missing, follows up once with only
 * them (TR-17).
 */
async function translateBatchWithFollowUp(
  deps: RunDeps,
  requestId: string,
  model: ModelChoice,
  batch: Paragraph[],
  messages: ProviderMessage[],
): Promise<BatchOutcome> {
  const translations: TranslatedParagraph[] = [];
  let current = messages;
  for (let round = 0; round < 2; round += 1) {
    const reply = await sendBatch(deps, round === 0 ? requestId : `${requestId}:f`, model, current);
    if (reply === null) {
      return { kind: 'cancelled' };
    }
    if (reply.type === 'storageError') {
      return { kind: 'storage', failure: reply.failure };
    }
    if (reply.type === 'batchError') {
      return reply.code === 'refused' ? { kind: 'refused' } : { kind: 'error', code: reply.code };
    }
    translations.push(...reply.translations);
    const validated = validateReply(batch, { translations });
    if (validated.missing.length === 0) {
      return { kind: 'ok', translations };
    }
    current = followUpMissing(
      { model: model.model, messages: current },
      { translations: reply.translations },
      validated.missing,
    ).messages;
  }
  return { kind: 'ok', translations };
}

/** What a stored-translation injection needs. */
export interface StoredDeps {
  episodes: EpisodeStore;
  view: RunView;
}

/** Reads and decides the stored translation of one key, without showing it. */
async function storedDecision(
  episodes: EpisodeStore,
  key: string,
  fingerprint: string,
): Promise<StoredTranslationDecision> {
  const record = await episodes.readTranslation(key);
  return decideStoredTranslation({ record, sourceFingerprint: fingerprint });
}

/** Shows a stored translation and its stale hint, if there is one. */
function showStored(view: RunView, decision: StoredTranslationDecision): void {
  if (decision.kind === 'miss') {
    return;
  }
  for (const translation of decision.record.paragraphs) {
    view.showParagraph(translation);
  }
  if (decision.stale) {
    view.showStale(decision.record);
  }
}

/**
 * Injects the stored translation of an episode on load, if any, and returns the
 * decision so the caller can set the badge (TR-28).
 */
export async function injectStored(
  episode: Episode,
  deps: StoredDeps,
): Promise<StoredTranslationDecision> {
  const fingerprint = sourceFingerprint(episode);
  const key = episodeRecordKey({
    kind: 'translation',
    site: episode.site,
    workId: episode.workId,
    episodeId: episode.episodeId,
  });
  const decision = await storedDecision(deps.episodes, key, fingerprint);
  showStored(deps.view, decision);
  return decision;
}

/** The paragraphs a matching checkpoint already holds, injected again after a reload. */
async function resumeFromCheckpoint(
  deps: RunDeps,
  key: string,
  model: ModelChoice,
  fingerprint: string,
): Promise<Map<string, TranslatedParagraph>> {
  const checkpoint = await deps.episodes.readCheckpoint(key);
  const resume = decideCheckpointResume({
    checkpoint,
    activeModel: model,
    sourceFingerprint: fingerprint,
  });
  const translated = new Map<string, TranslatedParagraph>();
  for (const translation of resume?.paragraphs ?? []) {
    translated.set(translation.id, translation);
    deps.view.showParagraph(translation);
  }
  return translated;
}

/** What one batch reports back to the run. */
type BatchControl = 'continue' | 'stop';

/** The state one run carries between batches. */
interface RunState {
  episode: Episode;
  catalog: Catalog;
  model: ModelChoice;
  fingerprint: string;
  translated: Map<string, TranslatedParagraph>;
}

/** Reports a failed batch outcome and returns its control. */
function reportFailure(
  outcome: Exclude<BatchOutcome, { kind: 'ok' }>,
  batch: Paragraph[],
  view: RunView,
): BatchControl {
  switch (outcome.kind) {
    case 'cancelled':
      return 'stop';
    case 'refused':
      for (const paragraph of batch) {
        view.showRefused(paragraph.id);
      }
      return 'continue';
    case 'error':
      view.showError(outcome.code);
      return 'stop';
    case 'storage':
      view.showStorageError(outcome.failure);
      return 'stop';
  }
}

/**
 * Translates one batch, reports it and checkpoints it. It returns stop after
 * a cancel or a provider error, and continue otherwise (a refusal included).
 */
async function runBatch(
  deps: RunDeps,
  state: RunState,
  unit: TranslationUnit,
  requestId: string,
): Promise<BatchControl> {
  const prompt = buildPrompt({
    catalog: state.catalog,
    context: unit.context,
    paragraphs: unit.paragraphs,
  });
  const outcome = await translateBatchWithFollowUp(deps, requestId, state.model, unit.paragraphs, [
    { role: 'user', content: prompt },
  ]);
  if (outcome.kind !== 'ok') {
    return reportFailure(outcome, unit.paragraphs, deps.view);
  }
  for (const translation of outcome.translations) {
    state.translated.set(translation.id, translation);
    deps.view.showParagraph(translation);
  }
  await deps.episodes.writeCheckpoint(
    episodeRecord(
      state.episode,
      state.fingerprint,
      [...state.translated.values()],
      state.model,
      deps.now(),
    ),
  );
  deps.view.showProgress(state.translated.size, state.episode.paragraphs.length);
  return 'continue';
}

/**
 * Runs one episode: a stored hit is injected, a checkpoint is resumed, and the
 * remaining paragraphs are translated batch by batch, checkpointed after each
 * one and stored when the run completes (TR-08, TR-26, TR-28, TR-43).
 * @throws {StorageError} when a store fails; the caller reports it (TR-44).
 */
export async function runEpisode(episode: Episode, deps: RunDeps): Promise<void> {
  const fingerprint = sourceFingerprint(episode);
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

  if (deps.refresh !== true) {
    const decision = await storedDecision(deps.episodes, translationKey, fingerprint);
    showStored(deps.view, decision);
    if (decision.kind === 'hit') {
      return;
    }
  }

  const activeModel = deps.activeModel;

  const catalogRecord = await deps.catalogs.read(episode.site, episode.workId);
  const storedCatalog = catalogRecord ?? emptyCatalog(episode.site, episode.workId);
  // A catalog with no style inherits the default, which may be null (FR-CAT-06).
  const catalog: Catalog = {
    ...storedCatalog,
    style: effectiveStyle(storedCatalog.style, deps.defaultStyle),
  };
  const translated =
    deps.refresh === true
      ? new Map<string, TranslatedParagraph>()
      : await resumeFromCheckpoint(deps, checkpointKey, activeModel, fingerprint);

  const state: RunState = { episode, catalog, model: activeModel, fingerprint, translated };
  const total = episode.paragraphs.length;
  deps.view.showProgress(translated.size, total);
  const remaining = episode.paragraphs.filter((paragraph) => !translated.has(paragraph.id));
  const units = batchUnits(remaining);
  const firstRemaining = episode.paragraphs.findIndex((paragraph) => !translated.has(paragraph.id));
  const firstUnit = units[0];
  if (firstUnit !== undefined && firstRemaining >= 0) {
    units[0] = {
      ...firstUnit,
      context: precedingWithin(episode.paragraphs, firstRemaining),
    };
  }
  for (const [index, unit] of units.entries()) {
    if (isAborted(deps.signal)) {
      return;
    }
    if ((await runBatch(deps, state, unit, `${episode.episodeId}:${index}`)) === 'stop') {
      return;
    }
  }
  if (isAborted(deps.signal) || translated.size < total) {
    return;
  }
  await deps.episodes.writeTranslation(
    episodeRecord(episode, fingerprint, [...translated.values()], activeModel, deps.now()),
  );
  await deps.episodes.deleteCheckpoint(checkpointKey);
}
