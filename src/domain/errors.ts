/** The failure kinds the extension reports to the user, in reporting order. */
export const TRANSLATION_ERROR_CODES = [
  'invalid-key',
  'rate-limit',
  'timeout',
  'refused',
  'bad-request',
  'provider',
] as const;

/** The failure kinds the extension reports to the user. */
export type TranslationErrorCode = (typeof TRANSLATION_ERROR_CODES)[number];

/** The options of a TranslationError: the cause and the provider's retry delay. */
export interface TranslationErrorOptions extends ErrorOptions {
  /** The delay the provider asked for, in milliseconds. */
  retryAfterMs?: number;
}

/** A translation failure with a stable code. */
export class TranslationError extends Error {
  readonly code: TranslationErrorCode;
  /** The delay the provider asked for, in milliseconds, or undefined. */
  readonly retryAfterMs: number | undefined;

  constructor(code: TranslationErrorCode, message: string, options?: TranslationErrorOptions) {
    super(message, options);
    this.name = 'TranslationError';
    this.code = code;
    this.retryAfterMs = options?.retryAfterMs;
  }
}

/** The failure kinds of a storage operation, in reporting order. */
export const STORAGE_ERROR_CODES = ['unavailable', 'quota', 'corrupt', 'unknown'] as const;

/** The failure kinds of a storage operation. */
export type StorageErrorCode = (typeof STORAGE_ERROR_CODES)[number];

/** The serializable fields of a storage failure, for a message reply. */
export interface StorageFailure {
  code: StorageErrorCode;
  recordKey: string;
  detail: string | null;
}

/** The options of a StorageError: the cause and the sanitized issue detail. */
export interface StorageErrorOptions extends ErrorOptions {
  /** The Zod issue paths and codes, never a message or a received value. */
  detail?: string;
}

/** A storage failure with a stable code and the record it concerns. */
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
    this.failure = { code, recordKey, detail: options?.detail ?? null };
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
