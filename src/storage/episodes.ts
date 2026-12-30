import { StorageError } from '@/domain/failure';
import {
  EPISODE_RECORD_VERSION,
  type EpisodeRecordKind,
  type EpisodeStore,
  episodeRecordKey,
  episodeRecordPrefix,
  type StoredTranslation,
} from '@/domain/translation';
import {
  StoredTranslationSchema,
  StoredTranslationSchemaV3,
  TimestampSchema,
} from '@/schemas/records';
import { z } from '@/schemas/zod';
import type { StorageArea } from './area';
import { issueDetail } from './record';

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

/** Whether a stored value is a version 3 episode record candidate. */
function isVersion3(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    (value as Record<string, unknown>).version === 3
  );
}

/**
 * Parses one stored episode record, migrating a valid version 3 record to
 * version 4 with an empty translated title (TR-26). A malformed version 3
 * record and versions 1 and 2 read as corrupt; the stored value is not
 * rewritten.
 */
function parseEpisodeRecord(value: unknown, key: string): StoredTranslation {
  if (isVersion3(value)) {
    const legacy = StoredTranslationSchemaV3.safeParse(value);
    if (legacy.success) {
      return {
        version: EPISODE_RECORD_VERSION,
        site: legacy.data.site,
        workId: legacy.data.workId,
        episodeId: legacy.data.episodeId,
        translatedBy: legacy.data.translatedBy,
        episodeTitle: '',
        paragraphs: legacy.data.paragraphs,
        sourceFingerprint: legacy.data.sourceFingerprint,
        updatedAtMs: legacy.data.updatedAtMs,
      };
    }
    throw new StorageError('corrupt', key, 'corrupt stored value', {
      detail: issueDetail(legacy.error),
    });
  }
  const current = StoredTranslationSchema.safeParse(value);
  if (!current.success) {
    throw new StorageError('corrupt', key, 'corrupt stored value', {
      detail: issueDetail(current.error),
    });
  }
  return current.data;
}

/**
 * Reads one episode record, migrates a version 3 record, and checks that it
 * names its key (TR-26). A record under another key is corrupt, and is not
 * deleted.
 */
async function readEpisodeRecord<T extends StoredTranslation>(
  area: StorageArea,
  key: string,
  kind: EpisodeRecordKind,
): Promise<T | null> {
  const values = await area.get([key]);
  const value = values[key];
  if (value === undefined) {
    return null;
  }
  const record = parseEpisodeRecord(value, key) as T;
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
 * is a corrupt StorageError; a valid version 3 record migrates on read to
 * version 4 (TR-23, TR-26).
 */
export function createEpisodeStore(area: StorageArea): EpisodeStore {
  return {
    readTranslation: (key) => readEpisodeRecord(area, key, 'translation'),
    writeTranslation: (record) => writeRecord(area, 'translation', record),
    readCheckpoint: (key) => readEpisodeRecord(area, key, 'checkpoint'),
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
