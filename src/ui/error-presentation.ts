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
  | 'options-model'
  | 'options-page'
  | 'options-catalog'
  | 'storage';

/** The copy and placement of one presented failure (TR-55). */
export interface FailurePresentation {
  readonly placement: FailurePlacement;
  readonly message: string;
}

/** The provider mapping: C-13 for an invalid key, C-14 for a rate limit, else C-12 (TR-55). */
function providerMessage(code: ProviderErrorCode): string {
  if (code === 'invalid-key') {
    return copy.invalidKey;
  }
  if (code === 'rate-limit') {
    return copy.requestLimit;
  }
  return copy.translationFailed;
}

/** The storage mapping: C-43 filled with its detail, C-44 filled with its record, else C-12 (TR-44, TR-55). */
function storageMessage(failure: StorageFailure): string {
  if (failure.code === 'corrupt') {
    return failure.detail === null
      ? copy.translationFailed
      : fill(copy.storageUnreadable, { record: failure.recordKey, detail: failure.detail });
  }
  if (failure.code === 'quota') {
    return fill(copy.storageFull, { record: failure.recordKey });
  }
  return copy.translationFailed;
}

/** The surface's placement, with the popup translation section split by cause source (TR-55). */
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
      return 'options-key';
    case 'options-model':
      return 'options-model';
    case 'options-page':
      return 'options-page';
    case 'options-catalog':
      return 'options-catalog';
    case 'storage':
      return 'storage';
  }
}

/** Resolves one failure and a surface into exact copy and placement (TR-55). */
export function presentFailure(failure: Failure, surface: FailureSurface): FailurePresentation {
  return {
    placement: placementOf(surface, failure.cause.source),
    message:
      failure.cause.source === 'provider'
        ? providerMessage(failure.cause.code)
        : storageMessage(failure.cause),
  };
}

/** The presentation of an unexpected non-domain exception: the existing C-12 fallback (TR-55). */
export function presentUnexpectedFailure(surface: FailureSurface): FailurePresentation {
  return {
    placement: placementOf(surface, 'provider'),
    message: copy.translationFailed,
  };
}

/** Runs an action and reports the C-12 fallback of an unexpected exception (TR-55). */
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
