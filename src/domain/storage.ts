/** The pattern of one storage-key part: non-empty and free of the `:` separator (TR-22). */
export const RECORD_KEY_PART_PATTERN = /^[^:]+$/;

/** Whether a value is one storage-key part (TR-22). */
export function isRecordKeyPart(value: string): boolean {
  return RECORD_KEY_PART_PATTERN.test(value);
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
