import type { Catalog, CatalogFileRead } from '@/domain/catalog';
import { isContainer } from '@/domain/text';
import { salvageCatalogRecord } from '@/schemas/records';

/**
 * Serializes a catalog to its file JSON (TR-51): its identity, name, style,
 * terms, notes and modification time.
 */
export function serializeCatalogFile(catalog: Catalog): string {
  const file: Catalog = {
    version: catalog.version,
    site: catalog.site,
    workId: catalog.workId,
    name: catalog.name,
    style: catalog.style,
    terms: catalog.terms,
    notes: catalog.notes,
    updatedAtMs: catalog.updatedAtMs,
  };
  return JSON.stringify(file, null, 2);
}

/**
 * Reads a catalog file (TR-51, TR-85, TR-86). A valid file returns its catalog; a readable
 * file with invalid leaves returns a draft with its issue paths; an unreadable
 * one returns the sanitized detail of what failed. A time that is missing or
 * invalid reads as `now`.
 */
export function parseCatalogFile(text: string, now: number): CatalogFileRead {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { kind: 'unreadable', detail: 'file: invalid_json' };
  }
  if (!isContainer(value) || Array.isArray(value)) {
    return { kind: 'unreadable', detail: 'file: invalid_type' };
  }
  const salvaged = salvageCatalogRecord(value, {
    identity: null,
    fallbackTime: now,
    root: 'file',
  });
  if (salvaged === null || salvaged.kind === 'unreadable') {
    return {
      kind: 'unreadable',
      detail: salvaged === null ? 'file: invalid_type' : salvaged.issues.join('; '),
    };
  }
  return salvaged.issues.length === 0
    ? { kind: 'valid', catalog: salvaged.catalog }
    : { kind: 'repair', catalog: salvaged.catalog, issues: salvaged.issues };
}
