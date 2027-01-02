import type { KeyId, ProviderId } from './provider';
import type { SiteId } from './site';

/** The provider failure codes, in reporting order. */
export const PROVIDER_ERROR_CODES = [
  'invalid-key',
  'rate-limit',
  'timeout',
  'refused',
  'bad-request',
  'provider',
] as const;

/** One provider failure code. */
export type ProviderErrorCode = (typeof PROVIDER_ERROR_CODES)[number];

/** The provider failure codes a key failure can carry. */
export const KEY_PROVIDER_ERROR_CODES = ['invalid-key'] as const;

/** One key provider failure code. */
export type KeyProviderErrorCode = (typeof KEY_PROVIDER_ERROR_CODES)[number];

/** The provider failure codes a model-list failure can carry; `refused` is translation-only. */
export const MODEL_LIST_PROVIDER_ERROR_CODES = [
  'invalid-key',
  'rate-limit',
  'timeout',
  'bad-request',
  'provider',
] as const;

/** One model-list provider failure code. */
export type ModelListProviderErrorCode = (typeof MODEL_LIST_PROVIDER_ERROR_CODES)[number];

/**
 * One provider failure cause: the source variant of a domain failure. A
 * translation failure keeps all provider codes; a model-list failure excludes
 * `refused` (TR-53, TR-64, TR-137).
 */
export interface ProviderFailure<Code extends ProviderErrorCode = ProviderErrorCode> {
  readonly source: 'provider';
  readonly code: Code;
  readonly retryAfterMs?: number;
}

/** The failure kinds of a storage operation, in reporting order. */
export const STORAGE_ERROR_CODES = ['unavailable', 'quota', 'corrupt', 'unknown'] as const;

/** One failure kind of a storage operation. */
export type StorageErrorCode = (typeof STORAGE_ERROR_CODES)[number];

/** The serializable fields of a storage failure, the storage cause of a failure (TR-44, TR-53). */
export interface StorageFailure {
  readonly source: 'storage';
  readonly code: StorageErrorCode;
  readonly recordKey: string;
  readonly detail: string | null;
}

/** The issue `params` key that names a detail code, such as `blank` (TR-44). */
export const ISSUE_CODE_PARAM = 'code';

/** One issue as its path, code and structured params, never a message or a value (TR-44). */
export interface IssueDetail {
  readonly path: readonly PropertyKey[];
  readonly code: string;
  /** The structured marker of a custom issue, which may name its code. */
  readonly params?: Record<string, unknown>;
}

/** One issue's code: the code its params names for a custom issue, otherwise its Zod code (TR-44). */
export function issueCode({ code, params }: IssueDetail): string {
  const named = params?.[ISSUE_CODE_PARAM];
  return code === 'custom' && typeof named === 'string' ? named : code;
}

/** Formats one issue as its path and code, with `root` for an empty path (TR-44). */
export function issueText({ path, code }: IssueDetail, root = ''): string {
  return `${path.length === 0 ? root : path.map(String).join('.')}: ${code}`;
}

/** The concepts a failure can describe (TR-53, TR-87). */
export const FAILURE_CONCEPTS = [
  'key',
  'model-list',
  'translation',
  'catalog',
  'settings',
  'episode-record',
  'storage',
] as const;

/** One concept a failure can describe. */
export type FailureConcept = (typeof FAILURE_CONCEPTS)[number];

/** One domain failure: what failed and its atomic cause. */
export type Failure =
  | {
      readonly concept: 'key';
      readonly subject: { readonly keyId: KeyId };
      readonly cause: ProviderFailure<KeyProviderErrorCode> | StorageFailure;
    }
  | {
      readonly concept: 'model-list';
      readonly subject: { readonly provider: ProviderId };
      readonly cause: ProviderFailure<ModelListProviderErrorCode> | StorageFailure;
    }
  | {
      readonly concept: 'translation';
      readonly cause: ProviderFailure<ProviderErrorCode> | StorageFailure;
    }
  | {
      readonly concept: 'catalog';
      readonly subject?: { readonly site: SiteId; readonly workId: string };
      readonly cause: StorageFailure;
    }
  | { readonly concept: 'settings'; readonly cause: StorageFailure }
  | { readonly concept: 'episode-record'; readonly cause: StorageFailure }
  | { readonly concept: 'storage'; readonly cause: StorageFailure };

/** The options of a ProviderError: the cause and the provider's retry delay. */
export interface ProviderErrorOptions extends ErrorOptions {
  /** The delay the provider asked for, in milliseconds. */
  readonly retryAfterMs?: number;
}

/** A provider-layer failure with a stable code (TR-20, TR-53). */
export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  /** The delay the provider asked for, in milliseconds, or undefined. */
  readonly retryAfterMs: number | undefined;

  constructor(code: ProviderErrorCode, message: string, options?: ProviderErrorOptions) {
    super(message, options);
    this.name = 'ProviderError';
    this.code = code;
    this.retryAfterMs = options?.retryAfterMs;
  }
}

/** The options of a StorageError: the cause and the sanitized issue detail. */
export interface StorageErrorOptions extends ErrorOptions {
  /** The Zod issue paths and codes, never a message or a received value. */
  readonly detail?: string;
}

/** A storage-layer failure with a stable code and the record it concerns (TR-44). */
export class StorageError extends Error {
  /** The failure a message can carry; the getters below read it. */
  readonly failure: StorageFailure;

  constructor(
    code: StorageErrorCode,
    recordKey: string,
    message: string,
    options?: StorageErrorOptions,
  ) {
    super(message, options);
    this.name = 'StorageError';
    this.failure = {
      source: 'storage',
      code,
      recordKey,
      detail: options?.detail ?? null,
    };
  }

  get code(): StorageErrorCode {
    return this.failure.code;
  }

  /** The storage key of the affected record, or `storage` when none single one is involved. */
  get recordKey(): string {
    return this.failure.recordKey;
  }

  /** The sanitized issue detail, for a corrupt error. */
  get detail(): string | null {
    return this.failure.detail;
  }
}
