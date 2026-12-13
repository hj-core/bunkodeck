/** The failure kinds the extension reports to the user. */
export type TranslationErrorCode =
  | 'invalid-key'
  | 'rate-limit'
  | 'timeout'
  | 'refused'
  | 'provider';

/** A translation failure with a stable code. */
export class TranslationError extends Error {
  readonly code: TranslationErrorCode;

  constructor(code: TranslationErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'TranslationError';
    this.code = code;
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
