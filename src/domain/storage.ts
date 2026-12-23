/** The failure kinds of a storage operation, in reporting order. */
export const STORAGE_ERROR_CODES = ['unavailable', 'quota', 'corrupt', 'unknown'] as const;

/** The failure kinds of a storage operation. */
export type StorageErrorCode = (typeof STORAGE_ERROR_CODES)[number];

/** The pattern of one storage-key part: non-empty and free of the `:` separator (TR-22). */
export const RECORD_KEY_PART_PATTERN = /^[^:]+$/;

/** Whether a value is one storage-key part (TR-22). */
export function isRecordKeyPart(value: string): boolean {
  return RECORD_KEY_PART_PATTERN.test(value);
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

/** The serializable fields of a storage failure, for a message reply. */
export interface StorageFailure {
  readonly code: StorageErrorCode;
  readonly recordKey: string;
  readonly detail: string | null;
}

/** The options of a StorageError: the cause and the sanitized issue detail. */
export interface StorageErrorOptions extends ErrorOptions {
  /** The Zod issue paths and codes, never a message or a received value. */
  readonly detail?: string;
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

/** The local storage usage in bytes. */
export interface StorageUsage {
  readonly usedBytes: number;
  readonly allowedBytes: number;
}

/** Reads the local storage usage for the storage section (TR-49). */
export interface StorageUsageStore {
  read(): Promise<StorageUsage>;
}
