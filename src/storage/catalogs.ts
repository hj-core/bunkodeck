import { z } from 'zod';
import {
  CATALOG_RECORD_VERSION,
  type CatalogRepair,
  type CatalogStore,
  type TermPair,
} from '@/domain/catalog';
import type { SiteId } from '@/domain/site';
import { isRecordKeyPart, StorageError } from '@/domain/storage';
import { catalogRecordKey, catalogRecordPrefix } from '@/pipeline/record-key';
import type { StorageArea } from './area';
import { issueText, readRecord } from './record';
import { CatalogSchema } from './schemas';

/** A non-empty text value, for the per-leaf repair checks. */
const TextSchema = z.string().min(1);

/** Whether a value is an object or array, which no text field can hold. */
function isContainer(value: unknown): boolean {
  return typeof value === 'object' && value !== null;
}

/**
 * Repairs one text slot: coerces its value to text and records its issue. A
 * container returns null, which makes the catalog unreadable.
 */
function repairText(value: unknown, path: string, issues: string[]): string | null {
  if (isContainer(value)) {
    return null;
  }
  const parsed = TextSchema.safeParse(value);
  if (parsed.success) {
    return parsed.data;
  }
  const code = parsed.error.issues[0]?.code ?? 'invalid_type';
  issues.push(issueText({ path: path.split('.'), code }));
  if (typeof value === 'string') {
    return value;
  }
  // null and undefined have no text; the issue recorded above is what the user sees.
  return value === undefined || value === null ? '' : String(value);
}

/** Coerces the term list, or returns null when an entry is not a 2-element list. */
function repairTerms(value: unknown, issues: string[]): TermPair[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const pairs: TermPair[] = [];
  for (const [index, entry] of value.entries()) {
    if (!Array.isArray(entry) || entry.length !== 2) {
      return null;
    }
    const source = repairText(entry[0], `terms.${index}.0`, issues);
    const target = repairText(entry[1], `terms.${index}.1`, issues);
    if (source === null || target === null) {
      return null;
    }
    pairs.push([source, target]);
  }
  return pairs;
}

/**
 * A stored modification time, or 0 when it is invalid. It is metadata that a
 * save always refreshes, so it is not part of the repair.
 */
function storedTime(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
}

/**
 * Opens a stored catalog that failed its schema for repair (TR-25, TR-46): the
 * draft holds every scalar leaf as text and the issue paths name what failed.
 * A record that is not a trustworthy catalog returns null.
 */
export function repairCatalog(site: SiteId, workId: string, value: unknown): CatalogRepair | null {
  if (!isContainer(value) || Array.isArray(value)) {
    return null;
  }
  const raw = value as Record<string, unknown>;
  if (
    raw.version !== CATALOG_RECORD_VERSION ||
    raw.site !== site ||
    raw.workId !== workId ||
    !isRecordKeyPart(workId)
  ) {
    return null;
  }
  const parsed = CatalogSchema.safeParse(value);
  if (parsed.success) {
    return { catalog: parsed.data, issues: [] };
  }
  const issues: string[] = [];
  const name = repairText(raw.name, 'name', issues);
  let style: string | null = null;
  if (raw.style !== null) {
    style = repairText(raw.style, 'style', issues);
  }
  const terms = repairTerms(raw.terms, issues);
  let notes: string | null = null;
  if (raw.notes !== null) {
    notes = repairText(raw.notes, 'notes', issues);
  }
  if (
    name === null ||
    (style === null && raw.style !== null) ||
    (notes === null && raw.notes !== null) ||
    terms === null
  ) {
    return null;
  }
  return {
    catalog: {
      version: CATALOG_RECORD_VERSION,
      site,
      workId,
      name,
      style,
      terms,
      notes,
      updatedAtMs: storedTime(raw.updatedAtMs),
    },
    issues,
  };
}

/** Creates the CatalogStore over a StorageArea (TR-25). */
export function createCatalogStore(area: StorageArea): CatalogStore {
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
      return value === undefined ? null : repairCatalog(site, workId, value);
    },
    async readRaw(site, workId) {
      const key = catalogRecordKey(site, workId);
      const values = await area.get([key]);
      return values[key];
    },
    async list() {
      const prefix = catalogRecordPrefix();
      const keys = (await area.keys()).filter((key) => key.startsWith(prefix));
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
