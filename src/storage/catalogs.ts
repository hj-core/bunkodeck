import { z } from 'zod';
import { StorageError } from '@/domain/errors';
import type { CatalogRepair, CatalogStore } from '@/domain/ports';
import type { TermPair } from '@/domain/types';
import { catalogRecordKey, catalogRecordPrefix } from '@/pipeline/record-key';
import type { StorageArea } from './area';
import { readRecord } from './record';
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
  issues.push(`${path}: ${parsed.error.issues[0]?.code ?? 'invalid_type'}`);
  if (typeof value === 'string') {
    return value;
  }
  // null and undefined have no text; the issue recorded above is what the user sees.
  return value === undefined || value === null ? '' : String(value);
}

/** Coerces the term list, or returns null when an entry is not a source/target pair. */
function repairTerms(value: unknown, issues: string[]): TermPair[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const pairs: TermPair[] = [];
  for (const [index, entry] of value.entries()) {
    if (!isContainer(entry) || Array.isArray(entry)) {
      return null;
    }
    const raw = entry as Record<string, unknown>;
    if (!('source' in raw) || !('target' in raw)) {
      return null;
    }
    const source = repairText(raw.source, `terms.${index}.source`, issues);
    const target = repairText(raw.target, `terms.${index}.target`, issues);
    if (source === null || target === null) {
      return null;
    }
    pairs.push({ source, target });
  }
  return pairs;
}

/** Coerces the note list, or returns null when an entry is a container. */
function repairNotes(value: unknown, issues: string[]): string[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const notes: string[] = [];
  for (const [index, entry] of value.entries()) {
    const note = repairText(entry, `notes.${index}`, issues);
    if (note === null) {
      return null;
    }
    notes.push(note);
  }
  return notes;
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
export function repairCatalog(workId: string, value: unknown): CatalogRepair | null {
  if (!isContainer(value) || Array.isArray(value)) {
    return null;
  }
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1 || raw.workId !== workId || workId === '' || workId.includes(':')) {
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
  const notes = repairNotes(raw.notes, issues);
  if (name === null || (style === null && raw.style !== null) || terms === null || notes === null) {
    return null;
  }
  return {
    catalog: {
      version: 1,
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
    async read(workId) {
      const catalog = await readRecord(area, catalogRecordKey(workId), CatalogSchema);
      if (catalog !== null && catalog.workId !== workId) {
        throw new StorageError('corrupt', catalogRecordKey(workId), 'corrupt stored value', {
          detail: 'workId: invalid_literal',
        });
      }
      return catalog;
    },
    async readForRepair(workId) {
      const key = catalogRecordKey(workId);
      const values = await area.get([key]);
      const value = values[key];
      return value === undefined ? null : repairCatalog(workId, value);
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
        return parsed.success && catalogRecordKey(parsed.data.workId) === key ? [parsed.data] : [];
      });
    },
    write: (catalog) => area.set({ [catalogRecordKey(catalog.workId)]: catalog }),
    delete: (workId) => area.remove([catalogRecordKey(workId)]),
  };
}
