import type { ZodType } from 'zod';
import { StorageError } from '@/domain/errors';
import type { StorageArea } from './area';

/** Parses a stored value, or throws a corrupt StorageError. */
export function parseStored<T>(schema: ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new StorageError('corrupt', 'corrupt stored value');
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
  return value === undefined ? null : parseStored(schema, value);
}
