import { StorageError } from '@/domain/failure';
import {
  type EpisodeRecordKind,
  type EpisodeStore,
  episodeRecordKey,
  episodeRecordPrefix,
  type StoredTranslation,
} from '@/domain/translation';
import { CheckpointSchema, StoredTranslationSchema, TimestampSchema } from '@/schemas/records';
import { z } from '@/schemas/zod';
import type { StorageArea } from './area';
import { readRecord } from './record';

/** The one field a clear needs from a record; the rest is stripped. */
const DatedRecordSchema = z.object({ updatedAtMs: TimestampSchema });

/** Writes one episode record under its derived key. */
async function writeRecord(
  area: StorageArea,
  kind: EpisodeRecordKind,
  record: StoredTranslation,
): Promise<void> {
  const key = episodeRecordKey({
    kind,
    site: record.site,
    workId: record.workId,
    episodeId: record.episodeId,
  });
  await area.set({ [key]: record });
}

/**
 * Reads one episode record and checks that it names its key (TR-26). A record
 * under another key is corrupt, and is not deleted.
 */
async function readEpisodeRecord<T extends StoredTranslation>(
  area: StorageArea,
  key: string,
  kind: EpisodeRecordKind,
  schema: z.ZodType<T>,
): Promise<T | null> {
  const record = await readRecord(area, key, schema);
  if (record === null) {
    return null;
  }
  const recordKey = episodeRecordKey({
    kind,
    site: record.site,
    workId: record.workId,
    episodeId: record.episodeId,
  });
  if (recordKey !== key) {
    throw new StorageError('corrupt', key, 'corrupt stored value', {
      detail: 'key: invalid_value',
    });
  }
  return record;
}

/**
 * Creates the EpisodeStore over a StorageArea. A record that fails its schema
 * is a corrupt StorageError; no earlier episode-record version was released,
 * so it has no migration (TR-23).
 */
export function createEpisodeStore(area: StorageArea): EpisodeStore {
  return {
    readTranslation: (key) => readEpisodeRecord(area, key, 'translation', StoredTranslationSchema),
    writeTranslation: (record) => writeRecord(area, 'translation', record),
    readCheckpoint: (key) => readEpisodeRecord(area, key, 'checkpoint', CheckpointSchema),
    writeCheckpoint: (record) => writeRecord(area, 'checkpoint', record),
    deleteCheckpoint: (key) => area.remove([key]),
    async clear(cutoffMs) {
      const prefixes = [episodeRecordPrefix('translation'), episodeRecordPrefix('checkpoint')];
      const keys = (await area.keys()).filter((key) =>
        prefixes.some((prefix) => key.startsWith(prefix)),
      );
      if (keys.length === 0) {
        return;
      }
      if (cutoffMs === undefined) {
        await area.remove(keys);
        return;
      }
      const values = await area.get(keys);
      const older = keys.filter((key) => {
        const dated = DatedRecordSchema.safeParse(values[key]);
        return dated.success && dated.data.updatedAtMs < cutoffMs;
      });
      if (older.length === 0) {
        return;
      }
      await area.remove(older);
    },
  };
}
