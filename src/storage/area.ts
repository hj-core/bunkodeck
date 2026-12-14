import { StorageError } from '@/domain/errors';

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
}

/** The operation that failed, for the error mapping. */
type StorageOperation = 'read' | 'write' | 'remove';

/**
 * Maps a storage rejection to a StorageError (TR-44). The message is fixed, so
 * the underlying text, a stored value or an API key never reaches it (TR-35).
 */
function storageError(error: unknown, operation: StorageOperation): StorageError {
  if (!(error instanceof Error)) {
    return new StorageError('unknown', 'unknown storage failure', { cause: error });
  }
  if (operation === 'write' && /quota/i.test(error.message)) {
    return new StorageError('quota', 'storage quota exceeded', { cause: error });
  }
  return new StorageError('unavailable', 'storage operation failed', { cause: error });
}

/** Runs a storage call, mapping its rejection to a StorageError. */
async function guarded<T>(operation: StorageOperation, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw storageError(error, operation);
  }
}

/**
 * Wraps `chrome.storage.local` as a StorageArea, mapping its rejections to
 * StorageError. Enumeration uses getKeys, so no stored value is read.
 */
export function chromeStorageArea(local: RawStorageLocal): StorageArea {
  return {
    get: (keys) => guarded('read', () => local.get(keys)),
    set: (items) => guarded('write', () => local.set(items)),
    remove: (keys) => guarded('remove', () => local.remove(keys)),
    keys: () => guarded('read', () => local.getKeys()),
  };
}
