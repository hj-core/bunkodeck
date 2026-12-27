import { issueCode, issueText, StorageError } from '@/domain/failure';
import type { ZodError, ZodType } from '@/schemas/zod';
import type { StorageArea } from './area';

/** The issue paths and codes of a failed parse, joined; it drops every received value. */
export function issueDetail(error: ZodError, root = ''): string {
  return error.issues
    .map((issue) => issueText({ path: issue.path, code: issueCode(issue) }, root))
    .join('; ');
}

/** Parses a stored value, or throws a corrupt StorageError naming its record. */
export function parseStored<T>(schema: ZodType<T>, value: unknown, recordKey: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new StorageError('corrupt', recordKey, 'corrupt stored value', {
      detail: issueDetail(parsed.error),
    });
  }
  return parsed.data;
}

/** Reads one record and parses it, or returns null when it is absent. */
export async function readRecord<T>(
  area: StorageArea,
  key: string,
  schema: ZodType<T>,
): Promise<T | null> {
  const values = await area.get([key]);
  const value = values[key];
  return value === undefined ? null : parseStored(schema, value, key);
}
