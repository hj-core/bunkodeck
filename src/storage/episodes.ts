import { z } from 'zod';
import type { EpisodeStore, StoredTranslation } from '@/domain/translation';
import {
  type EpisodeRecordKind,
  episodeRecordKey,
  episodeRecordPrefix,
} from '@/pipeline/episode-record-key';
import type { StorageArea } from './area';
import { readRecord } from './record';
import { CheckpointSchema, StoredTranslationSchema, TimestampSchema } from './schemas';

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
 * Creates the EpisodeStore over a StorageArea. A record that fails its schema
 * is a corrupt StorageError; no earlier episode-record version was released,
 * so it has no migration (TR-23).
 */
export function createEpisodeStore(area: StorageArea): EpisodeStore {
  return {
    readTranslation: (key) => readRecord(area, key, StoredTranslationSchema),
    writeTranslation: (record) => writeRecord(area, 'translation', record),
    readCheckpoint: (key) => readRecord(area, key, CheckpointSchema),
    writeCheckpoint: (record) => writeRecord(area, 'checkpoint', record),
    deleteCheckpoint: (key) => area.remove([key]),
    async clear(cutoffMs) {
      const prefixes = [episodeRecordPrefix('translation'), episodeRecordPrefix('checkpoint')];
      const keys = (await area.keys()).filter((key) =>
        prefixes.some((prefix) => key.startsWith(prefix)),
      );
      if (cutoffMs === undefined) {
        await area.remove(keys);
        return;
      }
      const values = await area.get(keys);
      const older = keys.filter((key) => {
        const dated = DatedRecordSchema.safeParse(values[key]);
        return dated.success && dated.data.updatedAtMs < cutoffMs;
      });
      await area.remove(older);
    },
  };
}
