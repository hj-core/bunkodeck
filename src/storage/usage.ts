import type { StorageUsageStore } from '@/domain/storage';
import type { StorageArea } from './area';

/** Reads the area's usage for the storage section (TR-49). */
export function createStorageUsageStore(area: StorageArea): StorageUsageStore {
  return {
    async read() {
      return { usedBytes: await area.getBytesInUse(), allowedBytes: area.quotaBytes() };
    },
  };
}
