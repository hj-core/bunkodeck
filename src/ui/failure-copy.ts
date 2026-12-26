import type { Failure, FailureConcept, ProviderErrorCode, StorageFailure } from '@/domain/failure';
import { copy, fill } from './copy';

/** The exhaustive generic copy of each failure concept (TR-55, TR-90). */
const conceptMessages: Record<FailureConcept, string> = {
  'model-list': fill(copy.cannotAccess, { resource: copy.modelList }),
  key: fill(copy.cannotAccess, { resource: copy.apiKey }),
  translation: copy.translationFailed,
  catalog: fill(copy.cannotAccess, { resource: copy.catalog }),
  settings: fill(copy.cannotAccess, { resource: copy.settings }),
  'episode-record': fill(copy.cannotAccess, { resource: copy.translation }),
  storage: fill(copy.cannotAccess, { resource: copy.storage }),
};

/** The generic copy for one failure concept (TR-55, TR-90). */
function conceptCopy(concept: FailureConcept): string {
  return conceptMessages[concept];
}

/** The provider cause mapping: C-13, C-14, else the concept copy (TR-55, TR-90). */
function providerCopy(failure: Failure, code: ProviderErrorCode): string {
  if (code === 'invalid-key') {
    return copy.invalidKey;
  }
  if (code === 'rate-limit') {
    return copy.requestLimit;
  }
  return conceptCopy(failure.concept);
}

/** The storage cause mapping: C-43, C-44, else the concept copy (TR-44, TR-55, TR-90). */
function storageCopy(failure: Failure, cause: StorageFailure): string {
  if (cause.code === 'corrupt' && cause.detail !== null) {
    return fill(copy.storageUnreadable, { record: cause.recordKey, detail: cause.detail });
  }
  if (cause.code === 'quota') {
    return fill(copy.storageFull, { record: cause.recordKey });
  }
  return conceptCopy(failure.concept);
}

/** Resolves one failure into exact copy from its cause and concept (TR-55, TR-90). */
export function failureCopy(failure: Failure): string {
  if (failure.cause.source === 'provider') {
    return providerCopy(failure, failure.cause.code);
  }
  return storageCopy(failure, failure.cause);
}

/** Resolves an unexpected non-domain exception in one concept scope (TR-90). */
export function unexpectedFailureCopy(scope: FailureConcept): string {
  return conceptCopy(scope);
}

/** Runs an action and reports the unexpected-failure copy of its concept scope (TR-90). */
export async function reportAction(
  run: () => Promise<void>,
  scope: FailureConcept,
  report: (message: string) => void,
): Promise<void> {
  try {
    await run();
  } catch {
    report(unexpectedFailureCopy(scope));
  }
}
