import { StorageError } from '@/domain/storage';

/**
 * The `chrome.storage.local` methods the area wraps. It mirrors the platform
 * object so the real storage is assignable, and its calls reject with the
 * platform's errors.
 */
export interface RawStorageLocal {
  get(keys: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  getKeys(): Promise<string[]>;
  getBytesInUse(keys?: string | string[] | null): Promise<number>;
  QUOTA_BYTES: number;
}

/**
 * The storage operations the stores use. It has the same operations as
 * `RawStorageLocal`, but every rejection is a `StorageError`, and `keys`
 * names the enumeration. Stores depend on this interface, so a test injects
 * a fake.
 */
export interface StorageArea {
  get(keys: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string[]): Promise<void>;
  /** Lists the stored key names without reading their values. */
  keys(): Promise<string[]>;
  /** The bytes this area uses, without reading a value. */
  getBytesInUse(): Promise<number>;
  /** The area's quota in bytes. */
  quotaBytes(): number;
}

/** The operation that failed, for the error mapping. */
type StorageOperation = 'read' | 'write' | 'remove';

/** The storage keys of an operation, joined, or `storage` when it targets none. */
function recordKeyOf(keys: string | string[] | null | undefined): string {
  if (typeof keys === 'string') {
    return keys;
  }
  return Array.isArray(keys) && keys.length > 0 ? keys.join(', ') : 'storage';
}

/**
 * Maps a storage rejection to a StorageError (TR-44). The message is fixed, so
 * the underlying text, a stored value or an API key never reaches it (TR-35).
 */
function storageError(
  error: unknown,
  operation: StorageOperation,
  recordKey: string,
): StorageError {
  if (!(error instanceof Error)) {
    return new StorageError('unknown', recordKey, 'unknown storage failure', { cause: error });
  }
  if (operation === 'write' && /quota/i.test(error.message)) {
    return new StorageError('quota', recordKey, 'storage quota exceeded', { cause: error });
  }
  return new StorageError('unavailable', recordKey, 'storage operation failed', { cause: error });
}

/** Runs a storage call, mapping its rejection to a StorageError. */
async function guarded<T>(
  operation: StorageOperation,
  recordKey: string,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw storageError(error, operation, recordKey);
  }
}

/**
 * Wraps `chrome.storage.local` as a StorageArea, mapping its rejections to
 * StorageError. Enumeration uses getKeys, so no stored value is read.
 */
export function chromeStorageArea(local: RawStorageLocal): StorageArea {
  return {
    get: (keys) => guarded('read', recordKeyOf(keys), () => local.get(keys)),
    set: (items) => guarded('write', recordKeyOf(Object.keys(items)), () => local.set(items)),
    remove: (keys) => guarded('remove', recordKeyOf(keys), () => local.remove(keys)),
    keys: () => guarded('read', 'storage', () => local.getKeys()),
    getBytesInUse: () => guarded('read', 'storage', () => local.getBytesInUse(null)),
    quotaBytes: () => local.QUOTA_BYTES,
  };
}
