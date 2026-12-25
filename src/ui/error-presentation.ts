import type { Failure, ProviderErrorCode, StorageFailure } from '@/domain/failure';
import { copy, fill } from './copy';

/** The surface or context that presents a failure (TR-55). */
export type FailureSurface =
  | 'popup-model'
  | 'popup-translation'
  | 'popup-action'
  | 'popup-export'
  | 'options-key'
  | 'options-model'
  | 'options-page'
  | 'options-catalog'
  | 'storage';

/** The UI placement a failure renders in (TR-55). */
export type FailurePlacement =
  | 'popup-model'
  | 'popup-translation-hint'
  | 'popup-translation-storage'
  | 'popup-translation-action'
  | 'popup-translation-export'
  | 'options-key'
  | 'options-page'
  | 'options-catalog'
  | 'storage';

/** The copy and placement of one presented failure (TR-55). */
export interface FailurePresentation {
  readonly placement: FailurePlacement;
  readonly message: string;
}

/** One surface in the popup translation section, where C-12 stays (TR-90). */
type TranslationSurface = 'popup-translation' | 'popup-action' | 'popup-export';

/** One surface outside the popup translation section, which can use the C-77 fallback (TR-90). */
type NonTranslationSurface = Exclude<FailureSurface, TranslationSurface>;

/** Whether a surface belongs to the popup translation section, where C-12 stays (TR-90). */
function isTranslationSection(surface: FailureSurface): surface is TranslationSurface {
  return (
    surface === 'popup-translation' || surface === 'popup-action' || surface === 'popup-export'
  );
}

/** The C-77 resource label for a surface outside translation (TR-90). */
function resourceOfSurface(surface: NonTranslationSurface): string {
  switch (surface) {
    case 'popup-model':
    case 'options-model':
      return copy.modelList;
    case 'options-key':
      return copy.apiKey;
    case 'options-catalog':
      return copy.catalog;
    case 'storage':
      return copy.storage;
    case 'options-page':
      return copy.settings;
  }
}

/** The C-77 resource label for a failure on a non-translation surface (TR-90). */
function resourceOf(failure: Failure, surface: NonTranslationSurface): string {
  if (failure.concept === 'model-list') {
    return copy.modelList;
  }
  if (failure.concept === 'key') {
    return copy.apiKey;
  }
  if (failure.concept === 'catalog') {
    return copy.catalog;
  }
  return resourceOfSurface(surface);
}

/** The C-77 message filled with the surface's resource (TR-90). */
function cannotAccess(resource: string): string {
  return fill(copy.cannotAccess, { resource });
}

/** The provider mapping: C-13/C-14, C-12 in translation, else C-77 (TR-55, TR-90). */
function providerMessage(
  failure: Failure,
  code: ProviderErrorCode,
  surface: FailureSurface,
): string {
  if (code === 'invalid-key') {
    return copy.invalidKey;
  }
  if (code === 'rate-limit') {
    return copy.requestLimit;
  }
  if (failure.concept === 'translation') {
    return copy.translationFailed;
  }
  if (isTranslationSection(surface)) {
    return copy.translationFailed;
  }
  return cannotAccess(resourceOf(failure, surface));
}

/** The storage mapping: C-43/C-44, C-12 in translation, else C-77 (TR-44, TR-55, TR-90). */
function storageMessage(failure: Failure, cause: StorageFailure, surface: FailureSurface): string {
  if (cause.code === 'corrupt' && cause.detail !== null) {
    return fill(copy.storageUnreadable, {
      record: cause.recordKey,
      detail: cause.detail,
    });
  }
  if (cause.code === 'quota') {
    return fill(copy.storageFull, { record: cause.recordKey });
  }
  if (failure.concept === 'translation') {
    return copy.translationFailed;
  }
  if (isTranslationSection(surface)) {
    return copy.translationFailed;
  }
  return cannotAccess(resourceOf(failure, surface));
}

/** The surface's placement, with the popup translation section split by cause source (UI-14, TR-55). */
function placementOf(surface: FailureSurface, source: 'provider' | 'storage'): FailurePlacement {
  switch (surface) {
    case 'popup-model':
      return 'popup-model';
    case 'popup-translation':
      return source === 'provider' ? 'popup-translation-hint' : 'popup-translation-storage';
    case 'popup-action':
      return 'popup-translation-action';
    case 'popup-export':
      return 'popup-translation-export';
    case 'options-key':
    case 'options-model':
      return 'options-key';
    case 'options-page':
      return 'options-page';
    case 'options-catalog':
      return 'options-catalog';
    case 'storage':
      return 'storage';
  }
}

/** Resolves one failure and a surface into exact copy and placement (TR-55, TR-90, UI-14). */
export function presentFailure(failure: Failure, surface: FailureSurface): FailurePresentation {
  if (failure.cause.source === 'provider') {
    return {
      placement: placementOf(surface, 'provider'),
      message: providerMessage(failure, failure.cause.code, surface),
    };
  }
  return {
    placement: placementOf(surface, 'storage'),
    message: storageMessage(failure, failure.cause, surface),
  };
}

/** The presentation of an unexpected non-domain exception: C-77 outside translation, C-12 inside (TR-90, UI-14). */
export function presentUnexpectedFailure(surface: FailureSurface): FailurePresentation {
  if (isTranslationSection(surface)) {
    return { placement: placementOf(surface, 'provider'), message: copy.translationFailed };
  }
  return {
    placement: placementOf(surface, 'provider'),
    message: cannotAccess(resourceOfSurface(surface)),
  };
}

/** Runs an action and reports the C-12/C-77 fallback of an unexpected exception (TR-90). */
export async function reportAction(
  run: () => Promise<void>,
  surface: FailureSurface,
  report: (message: string) => void,
): Promise<void> {
  try {
    await run();
  } catch {
    report(presentUnexpectedFailure(surface).message);
  }
}
