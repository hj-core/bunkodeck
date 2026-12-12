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
