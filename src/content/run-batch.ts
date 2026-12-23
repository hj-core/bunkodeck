import type { ModelChoice, ProviderMessage } from '@/domain/provider';
import type { StorageFailure } from '@/domain/storage';
import type { Paragraph, TranslatedParagraph, TranslationErrorCode } from '@/domain/translation';
import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
import { followUpMissing } from '@/pipeline/prompt';
import { validateReply } from '@/pipeline/validate';

/** What one batch request needs from the run. */
export interface BatchDeps {
  /** Sends one request to the service worker. */
  send: (request: WorkerRequest) => Promise<WorkerReply>;
  /** Stops the run between batches. */
  signal?: AbortSignal;
}

/** What a failed batch reports to the in-page view. */
export interface BatchView {
  showRefused(id: string): void;
  showError(code: TranslationErrorCode): void;
  showStorageError(failure: StorageFailure): void;
}

/** Returns whether the run was cancelled; a call, so a narrowing does not stick. */
export function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/**
 * Sends one request and returns its batch reply, a provider failure reply, or
 * null when the run was cancelled. An abort sends a cancel for the request.
 */
async function sendBatch(
  deps: BatchDeps,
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

/** A batch that did not complete, with the translations it did produce. */
export type BatchFailure =
  | { kind: 'incomplete'; translations: TranslatedParagraph[]; missingIds: string[] }
  | { kind: 'refused' }
  | { kind: 'error'; code: TranslationErrorCode }
  | { kind: 'storage'; failure: StorageFailure }
  | { kind: 'cancelled' };

/** The outcome of one batch, follow-up included. */
export type BatchOutcome = { kind: 'complete'; translations: TranslatedParagraph[] } | BatchFailure;

/** The rounds of one batch: the first request and one follow-up (TR-17). */
const BATCH_ROUNDS = 2;

/** The marker before a follow-up round number in a request ID (TR-17). */
const FOLLOW_UP_SUFFIX = ':f';

/**
 * Translates one batch and, when IDs are missing, follows up once with only
 * them (TR-17). Only accepted entries are kept: a later round fills a missing
 * ID and never replaces one already accepted (TR-16).
 */
export async function translateBatchWithFollowUp(
  deps: BatchDeps,
  requestId: string,
  model: ModelChoice,
  batch: Paragraph[],
  messages: ProviderMessage[],
): Promise<BatchOutcome> {
  const accepted = new Map<string, TranslatedParagraph>();
  let current = messages;
  let requested = batch;
  for (let round = 0; round < BATCH_ROUNDS; round += 1) {
    const reply = await sendBatch(
      deps,
      round === 0 ? requestId : `${requestId}${FOLLOW_UP_SUFFIX}${round}`,
      model,
      current,
    );
    if (reply === null) {
      return { kind: 'cancelled' };
    }
    if (reply.type === 'storageError') {
      return { kind: 'storage', failure: reply.failure };
    }
    if (reply.type === 'batchError') {
      return reply.code === 'refused' ? { kind: 'refused' } : { kind: 'error', code: reply.code };
    }
    const validated = validateReply(requested, { translations: reply.translations });
    for (const translation of validated.translations) {
      if (!accepted.has(translation.id)) {
        accepted.set(translation.id, translation);
      }
    }
    if (validated.missingIds.length === 0) {
      break;
    }
    requested = batch.filter((paragraph) => !accepted.has(paragraph.id));
    current = followUpMissing(
      { model: model.model, messages: current },
      { translations: reply.translations },
      validated.missingIds,
    ).messages;
  }
  const translations = batch.flatMap((paragraph) => accepted.get(paragraph.id) ?? []);
  const missingIds = batch
    .filter((paragraph) => !accepted.has(paragraph.id))
    .map((paragraph) => paragraph.id);
  return missingIds.length === 0
    ? { kind: 'complete', translations }
    : { kind: 'incomplete', translations, missingIds };
}

/** What one batch reports back to the run. */
export type BatchControl = 'complete' | 'stop';

/** Reports a failed batch outcome and returns its control. */
export function reportFailure(
  outcome: BatchFailure,
  batch: Paragraph[],
  view: BatchView,
): BatchControl {
  switch (outcome.kind) {
    case 'cancelled':
      return 'stop';
    case 'incomplete':
      view.showError('provider');
      return 'stop';
    case 'refused':
      for (const paragraph of batch) {
        view.showRefused(paragraph.id);
      }
      return 'stop';
    case 'error':
      view.showError(outcome.code);
      return 'stop';
    case 'storage':
      view.showStorageError(outcome.failure);
      return 'stop';
  }
}
