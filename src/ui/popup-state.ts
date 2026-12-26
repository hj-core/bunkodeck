import type { Failure } from '@/domain/failure';
import { type KeyId, keyIdOf, type ProviderId } from '@/domain/provider';
import type { KeyHint } from '@/domain/settings';
import type { SessionReply, SessionState } from '@/messaging/protocol';
import { copy, fill } from './copy';
import { type FailureCopyContext, failureCopy } from './failure-copy';

/** The copy context for translation-section failures, where generic fallbacks use C-12 (TR-90). */
const translationFailureCopyCtx: FailureCopyContext = { translationSection: true };

/** What the popup shows for the active tab. */
export type PopupState =
  { readonly kind: 'unsupported' } | { readonly kind: 'episode'; readonly session: SessionState };

/** Builds the popup state: unsupported when the tab has no session. */
export function popupState(session: SessionState | null): PopupState {
  return session === null ? { kind: 'unsupported' } : { kind: 'episode', session };
}

/**
 * The primary control's label: Stop while a run is in flight, Refresh when a
 * stored translation exists, otherwise Translate (UI-19).
 */
export function primaryLabel(session: SessionState): string {
  if (session.phase === 'running') {
    return copy.stop;
  }
  return session.hasStoredTranslation ? copy.refresh : copy.translate;
}

/** Whether any API key is saved (FR-KEY-04). */
export function hasAnyKey(keyHints: Record<KeyId, KeyHint>): boolean {
  return keyHints.opencode.present || keyHints.gemini.present;
}

/** The providers with a saved key, in provider order (FR-KEY-05). */
export function availableProviders(
  providers: readonly ProviderId[],
  keyHints: Record<KeyId, KeyHint>,
): ProviderId[] {
  return providers.filter((provider) => keyHints[keyIdOf(provider)]?.present === true);
}

/**
 * Whether the primary control is disabled: no key, no selected provider or
 * model, a selected provider's invalid-key failure, or a finished run still
 * writing; Stop stays enabled during a run (UI-19, FR-KEY-11, TR-77).
 */
export function startDisabled(session: SessionState, invalidKeyFailure = false): boolean {
  if (session.phase === 'running') {
    return false;
  }
  if (session.phase === 'finishing') {
    return true;
  }
  if (!hasAnyKey(session.keyHints)) {
    return true;
  }
  if (session.selectedProvider === null || session.activeModel === null) {
    return true;
  }
  return invalidKeyFailure;
}

/** The key prompt at the end of the model section, or null when a key is set (FR-KEY-04, TR-38, UI-20). */
export function keyPromptOf(session: SessionState): string | null {
  return hasAnyKey(session.keyHints) ? null : copy.keyPrompt;
}

/** The provider-caused hint failure of the run or context, or null (TR-55, TR-90). */
function hintFailureOf(session: SessionState): Failure | null {
  if (session.runFailure?.cause.source === 'provider') {
    return session.runFailure;
  }
  if (session.contextFailure?.cause.source === 'provider') {
    return session.contextFailure;
  }
  return null;
}

/** Whether the translation hint line shows a failure rather than the stale hint (TR-55, TR-90, UI-14). */
export function hintIsError(session: SessionState): boolean {
  return hintFailureOf(session) !== null;
}

/** The translation section's hint in priority order: error, then stale (FR-CACHE-02, TR-55, TR-90, UI-08, UI-14). */
export function hintOf(session: SessionState): string | null {
  const failure = hintFailureOf(session);
  if (failure !== null) {
    return failureCopy(failure, translationFailureCopyCtx);
  }
  return session.storedTranslationIsStale && session.phase !== 'running'
    ? copy.sourceChanged
    : null;
}

/**
 * The run's storage message line, or null when there is none (FR-STOR-01, FR-STOR-02,
 * TR-44, TR-55, TR-84, TR-90, UI-08, UI-14). C-43 needs a detail; without one the
 * generic failure shows (C-45 is options-only).
 */
export function runStorageHint(session: SessionState): string | null {
  return session.runFailure !== null && session.runFailure.cause.source === 'storage'
    ? failureCopy(session.runFailure, translationFailureCopyCtx)
    : null;
}

/** The storage message line of a context read, or null when there is none (TR-54, TR-55, TR-90, UI-08, UI-14). */
export function contextStorageHint(session: SessionState): string | null {
  return session.contextFailure !== null && session.contextFailure.cause.source === 'storage'
    ? failureCopy(session.contextFailure, translationFailureCopyCtx)
    : null;
}

/** The progress line (FR-TRANS-04, UI-08; C-17). */
export function progressText(session: SessionState): string {
  return fill(copy.progress, { done: session.done, total: session.total });
}

/** The refusal summary line, or null when no paragraph was refused (FR-ERR-02, UI-08; C-28). */
export function refusalText(session: SessionState): string | null {
  return session.refusedParagraphIds.length === 0 ? null : copy.refused;
}

/**
 * The popup message when the content script cannot serve the tab: C-15 for an
 * unsupported URL or a non-episode page, C-12 for an unresponsive episode page
 * (FR-SITE-01, TR-31, UI-08).
 */
export function unreachableText(supported: boolean, pageUnsupported = false): string {
  return supported && !pageUnsupported ? copy.translationFailed : copy.unsupportedPage;
}

/** Whether the export controls are enabled: a stored translation exists (FR-EXPORT-05, TR-78, UI-19). */
export function canExport(session: SessionState): boolean {
  return session.hasStoredTranslation;
}

/** What the popup does with an export reply. */
export type ExportOutcome =
  | { readonly kind: 'download'; readonly name: string; readonly text: string }
  | { readonly kind: 'reread' }
  | { readonly kind: 'error'; readonly message: string };

/** Maps an export reply to the popup's action: download, refresh, or show the failure (FR-EXPORT-01, FR-EXPORT-05, TR-32, TR-78). */
export function exportOutcome(reply: SessionReply | undefined): ExportOutcome {
  if (reply?.type === 'export' && reply.file !== null) {
    return { kind: 'download', name: reply.file.name, text: reply.file.text };
  }
  if (reply?.type === 'failure') {
    return { kind: 'error', message: failureCopy(reply.failure, translationFailureCopyCtx) };
  }
  return { kind: 'reread' };
}
