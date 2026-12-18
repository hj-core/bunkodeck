import type { CatalogStore } from '@/domain/ports';
import { catalogRecordKey, catalogRecordPrefix } from '@/pipeline/record-key';
import type { StorageArea } from './area';
import { parseStored, readRecord } from './record';
import { CatalogSchema } from './schemas';

/** Creates the CatalogStore over a StorageArea (TR-25). */
export function createCatalogStore(area: StorageArea): CatalogStore {
  return {
    read: (workId) => readRecord(area, catalogRecordKey(workId), CatalogSchema),
    async list() {
      const prefix = catalogRecordPrefix();
      const keys = (await area.keys()).filter((key) => key.startsWith(prefix));
      const values = await area.get(keys);
      return keys.flatMap((key) => {
        const value = values[key];
        return value === undefined ? [] : [parseStored(CatalogSchema, value, key)];
      });
    },
    write: (catalog) => area.set({ [catalogRecordKey(catalog.workId)]: catalog }),
    delete: (workId) => area.remove([catalogRecordKey(workId)]),
  };
}
