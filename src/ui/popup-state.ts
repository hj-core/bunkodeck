import type { SessionReply, SessionState } from '@/messaging/protocol';
import { copy, fill } from './copy';
import { failureText } from './error-copy';

/** What the popup shows for the active tab. */
export type PopupState =
  { readonly kind: 'unsupported' } | { readonly kind: 'episode'; readonly session: SessionState };

/** Builds the popup state: unsupported when the tab has no session. */
export function popupState(session: SessionState | null): PopupState {
  return session === null ? { kind: 'unsupported' } : { kind: 'episode', session };
}

/**
 * The primary control's label: Stop while a run is in flight, Refresh when a
 * stored translation exists, otherwise Translate (TR-31).
 */
export function primaryLabel(session: SessionState): string {
  if (session.phase === 'running') {
    return copy.stop;
  }
  return session.hasStoredTranslation ? copy.refresh : copy.translate;
}

/** Whether the primary control is disabled: a finished run is still writing (TR-31). */
export function startDisabled(session: SessionState): boolean {
  return session.phase === 'finishing';
}

/** The key prompt at the end of the model section, or null when a key is set (TR-38). */
export function keyPromptOf(session: SessionState): string | null {
  return session.keyPresent ? null : copy.keyPrompt;
}

/** Whether the translation hint line shows a failure rather than the stale hint (TR-55). */
export function hintIsError(session: SessionState): boolean {
  return (
    session.runFailure?.cause.source === 'provider' ||
    session.contextFailure?.cause.source === 'provider'
  );
}

/** The translation section's hint in priority order: error, then stale (TR-45, TR-55). */
export function hintOf(session: SessionState): string | null {
  if (session.runFailure !== null && session.runFailure.cause.source === 'provider') {
    return failureText(session.runFailure);
  }
  if (session.contextFailure !== null && session.contextFailure.cause.source === 'provider') {
    return failureText(session.contextFailure);
  }
  return session.storedTranslationIsStale && session.phase !== 'running'
    ? copy.sourceChanged
    : null;
}

/**
 * The run's storage message line, or null when there is none. C-43 needs a
 * detail; without one the generic failure shows (C-45 is options-only).
 */
export function runStorageHint(session: SessionState): string | null {
  return session.runFailure !== null && session.runFailure.cause.source === 'storage'
    ? failureText(session.runFailure)
    : null;
}

/** The storage message line of a context read, or null when there is none (TR-31, TR-55). */
export function contextStorageHint(session: SessionState): string | null {
  return session.contextFailure !== null && session.contextFailure.cause.source === 'storage'
    ? failureText(session.contextFailure)
    : null;
}

/** The progress line. */
export function progressText(session: SessionState): string {
  return fill(copy.progress, { done: session.done, total: session.total });
}

/** The refusal summary line, or null when no paragraph was refused (FR-ERR-02). */
export function refusalText(session: SessionState): string | null {
  return session.refusedParagraphIds.length === 0 ? null : copy.refused;
}

/**
 * The popup message when the content script cannot serve the tab: C-15 for an
 * unsupported URL or a non-episode page, C-12 for an unresponsive episode page
 * (FR-SITE-01).
 */
export function unreachableText(supported: boolean, pageUnsupported = false): string {
  return supported && !pageUnsupported ? copy.translationFailed : copy.unsupportedPage;
}

/** Whether the export controls are enabled: a stored translation exists (FR-EXPORT-01). */
export function canExport(session: SessionState): boolean {
  return session.hasStoredTranslation;
}

/** What the popup does with an export reply. */
export type ExportOutcome =
  | { readonly kind: 'download'; readonly name: string; readonly text: string }
  | { readonly kind: 'reread' }
  | { readonly kind: 'error'; readonly message: string };

/** Maps an export reply to the popup's action: download, refresh, or show the failure. */
export function exportOutcome(reply: SessionReply | undefined): ExportOutcome {
  if (reply?.type === 'export' && reply.file !== null) {
    return { kind: 'download', name: reply.file.name, text: reply.file.text };
  }
  if (reply?.type === 'failure') {
    return { kind: 'error', message: failureText(reply.failure) };
  }
  return { kind: 'reread' };
}
