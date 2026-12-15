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

/** The failure kinds of a storage operation. */
export type StorageErrorCode = 'unavailable' | 'quota' | 'corrupt' | 'unknown';

/** A storage failure with a stable code. */
export class StorageError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'StorageError';
    this.code = code;
  }
}
