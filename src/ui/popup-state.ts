import type { TranslationErrorCode } from '@/domain/translation';
import type { RunState, SessionReply } from '@/messaging/protocol';
import { copy, fill } from './copy';
import { failureMessage } from './storage-section';

/** What the popup shows for the active tab. */
export type PopupState = { kind: 'unsupported' } | { kind: 'episode'; run: RunState };

/** The copy of each failure code. */
const ERROR_COPY: Record<TranslationErrorCode, string> = {
  'invalid-key': copy.invalidKey,
  'rate-limit': copy.requestLimit,
  timeout: copy.translationFailed,
  refused: copy.refused,
  'bad-request': copy.translationFailed,
  provider: copy.translationFailed,
};

/** The copy of one failure code. */
export function errorCopy(code: TranslationErrorCode): string {
  return ERROR_COPY[code];
}

/** Builds the popup state: unsupported when the tab has no session. */
export function popupState(run: RunState | null): PopupState {
  return run === null ? { kind: 'unsupported' } : { kind: 'episode', run };
}

/** The start control's label: Translate while idle, Stop while running (TR-31). */
export function startLabel(running: boolean): string {
  return running ? copy.stop : copy.translate;
}

/** The one hint the popup shows, in priority order: error, stale, key prompt. */
export function hintOf(run: RunState): string | null {
  if (run.error !== null) {
    return errorCopy(run.error);
  }
  if (run.storedTranslationIsStale && !run.running) {
    return copy.sourceChanged;
  }
  return run.keyPresent ? null : copy.keyPrompt;
}

/**
 * The storage message line, or null when there is none. C-43 needs a detail;
 * without one the generic failure shows (C-45 is options-only).
 */
export function storageHint(run: RunState): string | null {
  return run.storageError === null ? null : failureMessage(run.storageError);
}

/** The progress line. */
export function progressText(run: RunState): string {
  return fill(copy.progress, { done: run.done, total: run.total });
}

/** Whether the export controls are enabled: a stored translation exists (FR-EXPORT-01). */
export function canExport(run: RunState): boolean {
  return run.hasStoredTranslation;
}

/** What the popup does with an export reply. */
export type ExportOutcome =
  | { kind: 'download'; name: string; text: string }
  | { kind: 'refresh' }
  | { kind: 'error'; message: string };

/** Maps an export reply to the popup's action: download, refresh, or show the failure. */
export function exportOutcome(reply: SessionReply | undefined): ExportOutcome {
  if (reply?.type === 'export' && reply.file !== null) {
    return { kind: 'download', name: reply.file.name, text: reply.file.text };
  }
  if (reply?.type === 'storageError') {
    return { kind: 'error', message: failureMessage(reply.failure) };
  }
  return { kind: 'refresh' };
}
