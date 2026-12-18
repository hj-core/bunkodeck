import type { EpisodeStore } from '@/domain/ports';
import type { StoredTranslation } from '@/domain/types';
import { episodeRecordKey, episodeRecordPrefix } from '@/pipeline/episode-record-key';
import type { StorageArea } from './area';
import { parseStored, readRecord } from './record';
import { CheckpointSchema, StoredTranslationSchema } from './schemas';

/** Writes one episode record under its derived key. */
async function writeRecord(
  area: StorageArea,
  kind: 'translation' | 'checkpoint',
  record: StoredTranslation,
): Promise<void> {
  const key = episodeRecordKey({ kind, workId: record.workId, episodeId: record.episodeId });
  await area.set({ [key]: record });
}

/**
 * Creates the EpisodeStore over a StorageArea. A record that fails its schema
 * is a corrupt StorageError; the episode record has no version 1 migration
 * (TR-23).
 */
export function createEpisodeStore(area: StorageArea): EpisodeStore {
  return {
    readTranslation: (key) => readRecord(area, key, StoredTranslationSchema),
    async listTranslations() {
      const prefix = episodeRecordPrefix('translation');
      const keys = (await area.keys()).filter((key) => key.startsWith(prefix));
      const values = await area.get(keys);
      return keys.flatMap((key) => {
        const value = values[key];
        return value === undefined ? [] : [parseStored(StoredTranslationSchema, value, key)];
      });
    },
    writeTranslation: (record) => writeRecord(area, 'translation', record),
    readCheckpoint: (key) => readRecord(area, key, CheckpointSchema),
    writeCheckpoint: (record) => writeRecord(area, 'checkpoint', record),
    deleteCheckpoint: (key) => area.remove([key]),
    async clear() {
      const prefixes = [episodeRecordPrefix('translation'), episodeRecordPrefix('checkpoint')];
      const keys = (await area.keys()).filter((key) =>
        prefixes.some((prefix) => key.startsWith(prefix)),
      );
      await area.remove(keys);
    },
  };
}
