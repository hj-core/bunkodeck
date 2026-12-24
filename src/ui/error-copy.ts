import { StorageError, type StorageFailure } from '@/domain/storage';
import type { TranslationErrorCode } from '@/domain/translation';
import { copy, fill } from './copy';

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

/** The copy of a model-list failure: C-13 for an invalid key, C-14 for a rate limit, otherwise C-12. */
export function modelListErrorCopy(code: TranslationErrorCode): string {
  if (code === 'invalid-key') {
    return copy.invalidKey;
  }
  if (code === 'rate-limit') {
    return copy.requestLimit;
  }
  return copy.translationFailed;
}

/** The message of a storage failure; C-43 needs a detail, C-44 needs none. */
export function failureMessage(failure: StorageFailure): string {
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

/** Runs an action and reports its failure message: its storage message, or C-12 (TR-44). */
export async function runReporting(
  run: () => Promise<void>,
  report: (message: string) => void,
): Promise<void> {
  try {
    await run();
  } catch (error) {
    report(error instanceof StorageError ? failureMessage(error.failure) : copy.translationFailed);
  }
}
