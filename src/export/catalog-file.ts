import { z } from 'zod';
import { CATALOG_RECORD_VERSION, type Catalog, type TermPair } from '@/domain/catalog';
import { SITE_IDS, type SiteId } from '@/domain/site';
import { RECORD_KEY_PART_PATTERN } from '@/domain/storage';

/** A file time: a non-negative integer, or nothing when it is absent or invalid. */
const FileTimeSchema = z.number().int().nonnegative().optional().catch(undefined);

/**
 * The catalog file of TR-51: the stored record's fields, its time included.
 * An unknown key is stripped, and a time that is missing or invalid is dropped.
 */
const CatalogFileSchema = z.object({
  version: z.literal(CATALOG_RECORD_VERSION),
  site: z.enum(SITE_IDS),
  workId: z.string().min(1).regex(RECORD_KEY_PART_PATTERN),
  name: z.string().min(1),
  style: z.string().min(1).nullable(),
  terms: z.array(z.tuple([z.string().min(1), z.string().min(1)])),
  notes: z.string().min(1).nullable(),
  updatedAtMs: FileTimeSchema,
});

/** The parsed catalog file. */
type CatalogFile = z.infer<typeof CatalogFileSchema>;

/**
 * The outcome of reading a catalog file: a valid catalog, a readable file
 * with invalid leaves to edit, or the detail of a file that cannot be shown.
 */
export type CatalogFileRead =
  | { readonly kind: 'valid'; readonly catalog: Catalog }
  | { readonly kind: 'repair'; readonly catalog: Catalog; readonly issues: string[] }
  | { readonly kind: 'unreadable'; readonly detail: string };

/** Whether a value is an object or array, which no text field can hold. */
function isContainer(value: unknown): boolean {
  return typeof value === 'object' && value !== null;
}

/** Reads the value at one path of a parsed file. */
function valueAt(root: unknown, path: PropertyKey[]): unknown {
  let current: unknown = root;
  for (const key of path) {
    if (typeof current !== 'object' || current === null) {
      return undefined;
    }
    current = (current as Record<PropertyKey, unknown>)[key];
  }
  return current;
}

/** One issue as its path and code, never a value (TR-44). */
function issueText(path: PropertyKey[], code: string): string {
  return `${path.length === 0 ? 'file' : path.map(String).join('.')}: ${code}`;
}

/**
 * Whether an issue makes the file unreadable (TR-51): its identity, its term
 * structure, or a container where text belongs. A scalar leaf is repairable.
 */
function isFatal(root: unknown, issue: z.core.$ZodIssue): boolean {
  const [head, index, at] = issue.path;
  if (head === 'version' || head === 'site' || head === 'workId') {
    return true;
  }
  if (head === 'terms' && index !== undefined && at !== undefined) {
    return isContainer(valueAt(root, issue.path));
  }
  if (head === 'terms') {
    return true;
  }
  return isContainer(valueAt(root, issue.path));
}

/** A scalar leaf as draft text, or '' when it has none. */
function draftText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  return value === undefined || value === null ? '' : String(value);
}

/** Builds the marked draft of a readable file that fails its schema (TR-51). */
function repairDraft(
  raw: Record<string, unknown>,
  site: SiteId,
  workId: string,
  now: number,
): Catalog {
  // A fatal issue would have returned already, so the terms are pairs of scalars.
  const terms = (raw.terms as unknown[]).map((entry) => {
    const pair = entry as unknown[];
    return [draftText(pair[0]), draftText(pair[1])] as TermPair;
  });
  return {
    version: CATALOG_RECORD_VERSION,
    site,
    workId,
    name: draftText(raw.name),
    style: raw.style === null ? null : draftText(raw.style),
    terms,
    notes: raw.notes === null ? null : draftText(raw.notes),
    updatedAtMs: FileTimeSchema.parse(raw.updatedAtMs) ?? now,
  };
}

/**
 * Serializes a catalog to its file JSON (TR-51): its identity, name, style,
 * terms, notes and modification time.
 */
export function serializeCatalogFile(catalog: Catalog): string {
  const file: CatalogFile = {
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
 * Reads a catalog file (TR-51). A valid file returns its catalog; a readable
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
  const raw = value as Record<string, unknown>;
  const parsed = CatalogFileSchema.safeParse(raw);
  if (parsed.success) {
    return {
      kind: 'valid',
      catalog: { ...parsed.data, updatedAtMs: parsed.data.updatedAtMs ?? now },
    };
  }
  const issues = parsed.error.issues.map((issue) => issueText(issue.path, issue.code));
  if (parsed.error.issues.some((issue) => isFatal(raw, issue))) {
    return { kind: 'unreadable', detail: issues.join('; ') };
  }
  // The identity fields have no issue, since any would be fatal.
  return {
    kind: 'repair',
    catalog: repairDraft(raw, raw.site as SiteId, raw.workId as string, now),
    issues,
  };
}
