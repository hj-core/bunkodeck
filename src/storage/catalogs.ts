import {
  CATALOG_RECORD_PREFIX,
  type CatalogRepair,
  type CatalogStore,
  catalogRecordKey,
} from '@/domain/catalog';
import { StorageError } from '@/domain/failure';
import type { SiteId } from '@/domain/site';
import { CatalogSchema, salvageCatalogRecord } from '@/schemas/records';
import type { StorageArea } from './area';
import { readRecord } from './record';

/**
 * Opens a stored catalog that failed its schema for repair (TR-25, TR-121, TR-70): the
 * draft holds every scalar leaf as text and the issue paths name what failed.
 * A record that is not a trustworthy catalog returns null.
 */
export function repairCatalog(
  site: SiteId,
  workId: string,
  value: unknown,
  fallbackTime: number = Date.now(),
): CatalogRepair | null {
  const salvaged = salvageCatalogRecord(value, {
    identity: { site, workId },
    fallbackTime,
  });
  if (salvaged === null || salvaged.kind === 'unreadable') {
    return null;
  }
  return { catalog: salvaged.catalog, issues: salvaged.issues };
}

/** Creates the CatalogStore over a StorageArea (TR-25, TR-69, TR-81). */
export function createCatalogStore(area: StorageArea, now: () => number = Date.now): CatalogStore {
  return {
    async read(site, workId) {
      const key = catalogRecordKey(site, workId);
      const catalog = await readRecord(area, key, CatalogSchema);
      if (catalog !== null && (catalog.site !== site || catalog.workId !== workId)) {
        const detail = catalog.site !== site ? 'site: invalid_literal' : 'workId: invalid_literal';
        throw new StorageError('corrupt', key, 'corrupt stored value', { detail });
      }
      return catalog;
    },
    async readForRepair(site, workId) {
      const key = catalogRecordKey(site, workId);
      const values = await area.get([key]);
      const value = values[key];
      return value === undefined ? null : repairCatalog(site, workId, value, now());
    },
    async readRaw(site, workId) {
      const key = catalogRecordKey(site, workId);
      const values = await area.get([key]);
      return values[key];
    },
    async list() {
      const keys = (await area.keys()).filter((key) => key.startsWith(CATALOG_RECORD_PREFIX));
      if (keys.length === 0) {
        return [];
      }
      const values = await area.get(keys);
      return keys.flatMap((key) => {
        const value = values[key];
        if (value === undefined) {
          return [];
        }
        const parsed = CatalogSchema.safeParse(value);
        return parsed.success && catalogRecordKey(parsed.data.site, parsed.data.workId) === key
          ? [parsed.data]
          : [];
      });
    },
    write: (catalog) => area.set({ [catalogRecordKey(catalog.site, catalog.workId)]: catalog }),
    delete: (site, workId) => area.remove([catalogRecordKey(site, workId)]),
  };
}
