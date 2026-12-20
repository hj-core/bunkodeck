import type { ZodError, ZodType } from 'zod';
import { StorageError } from '@/domain/storage';
import type { StorageArea } from './area';

/** One issue as its path and code, never a message or a value (TR-44). */
export interface IssueDetail {
  path: readonly PropertyKey[];
  code: string;
}

/** Formats one issue as its path and code, with `root` for an empty path (TR-44). */
export function issueText({ path, code }: IssueDetail, root = ''): string {
  return `${path.length === 0 ? root : path.map(String).join('.')}: ${code}`;
}

/** The issue paths and codes of a failed parse, joined; it drops every received value. */
export function issueDetail(error: ZodError, root = ''): string {
  return error.issues.map((issue) => issueText(issue, root)).join('; ');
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
