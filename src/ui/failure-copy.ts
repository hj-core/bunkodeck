import type { Failure, ProviderErrorCode, StorageFailure } from '@/domain/failure';
import { copy, fill } from './copy';

/** The semantic copy context: translation-section fallback or an explicit fallback resource (TR-55, TR-90). */
export type FailureCopyContext =
  | { readonly translationSection: true }
  | { readonly translationSection: false; readonly fallbackResource: string };

/** The C-77 message for a resource label (TR-90). */
function cannotAccess(resource: string): string {
  return fill(copy.cannotAccess, { resource });
}

/** The resource label for a non-translation failure: its concept label or the explicit fallback (TR-90). */
function resourceOf(failure: Failure, fallbackResource: string): string {
  if (failure.concept === 'model-list') {
    return copy.modelList;
  }
  if (failure.concept === 'key') {
    return copy.apiKey;
  }
  if (failure.concept === 'catalog') {
    return copy.catalog;
  }
  return fallbackResource;
}

/** The generic failure copy: C-12 for translation or the translation section, else C-77 (TR-90). */
function genericCopy(failure: Failure, context: FailureCopyContext): string {
  if (failure.concept === 'translation' || context.translationSection) {
    return copy.translationFailed;
  }
  return cannotAccess(resourceOf(failure, context.fallbackResource));
}

/** The provider cause mapping: C-13, C-14, else generic (TR-55, TR-90). */
function providerCopy(
  failure: Failure,
  code: ProviderErrorCode,
  context: FailureCopyContext,
): string {
  if (code === 'invalid-key') {
    return copy.invalidKey;
  }
  if (code === 'rate-limit') {
    return copy.requestLimit;
  }
  return genericCopy(failure, context);
}

/** The storage cause mapping: C-43, C-44, else generic (TR-44, TR-55, TR-90). */
function storageCopy(failure: Failure, cause: StorageFailure, context: FailureCopyContext): string {
  if (cause.code === 'corrupt' && cause.detail !== null) {
    return fill(copy.storageUnreadable, { record: cause.recordKey, detail: cause.detail });
  }
  if (cause.code === 'quota') {
    return fill(copy.storageFull, { record: cause.recordKey });
  }
  return genericCopy(failure, context);
}

/** Resolves one failure and its semantic context into exact copy (TR-55, TR-90). */
export function failureCopy(failure: Failure, context: FailureCopyContext): string {
  if (failure.cause.source === 'provider') {
    return providerCopy(failure, failure.cause.code, context);
  }
  return storageCopy(failure, failure.cause, context);
}

/** Resolves an unexpected non-domain exception into C-12 inside translation or C-77 outside (TR-90). */
export function unexpectedFailureCopy(context: FailureCopyContext): string {
  return context.translationSection
    ? copy.translationFailed
    : cannotAccess(context.fallbackResource);
}

/** Runs an action and reports the C-12/C-77 fallback of an unexpected exception (TR-90). */
export async function reportAction(
  run: () => Promise<void>,
  context: FailureCopyContext,
  report: (message: string) => void,
): Promise<void> {
  try {
    await run();
  } catch {
    report(unexpectedFailureCopy(context));
  }
}
