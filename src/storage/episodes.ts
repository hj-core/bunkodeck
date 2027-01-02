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
  StoredTranslationSchemaV4,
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

/** Reads the version field of a plain object, or undefined. */
function versionOf(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  return (value as Record<string, unknown>).version;
}

/** Rewrites one legacy body ID to the sectioned body ID, keeping other IDs unchanged (TR-122). */
function migrateParagraphId(id: string, episodeId: string): string {
  const prefix = `${episodeId}:`;
  if (!id.startsWith(prefix)) {
    return id;
  }
  const suffix = id.slice(prefix.length);
  return /^\d+$/.test(suffix) ? `${episodeId}:body:${suffix}` : id;
}

/** The version 4 record shape after its schema validated. */
type StoredTranslationV4 = z.infer<typeof StoredTranslationSchemaV4>;

/** The version 3 record shape after its schema validated. */
type StoredTranslationV3 = z.infer<typeof StoredTranslationSchemaV3>;

/** Migrates a valid version 3 record to version 4 by adding an empty title (TR-122). */
function migrateV3ToV4(record: StoredTranslationV3): StoredTranslationV4 {
  return {
    version: 4,
    site: record.site,
    workId: record.workId,
    episodeId: record.episodeId,
    translatedBy: record.translatedBy,
    episodeTitle: '',
    paragraphs: record.paragraphs,
    sourceFingerprint: record.sourceFingerprint,
    updatedAtMs: record.updatedAtMs,
  };
}

/** Migrates a valid version 4 record to version 5 by rewriting legacy body IDs (TR-122). */
function migrateV4ToV5(record: StoredTranslationV4): StoredTranslation {
  return {
    version: EPISODE_RECORD_VERSION,
    site: record.site,
    workId: record.workId,
    episodeId: record.episodeId,
    translatedBy: record.translatedBy,
    episodeTitle: record.episodeTitle,
    paragraphs: record.paragraphs.map((paragraph) => ({
      id: migrateParagraphId(paragraph.id, record.episodeId),
      text: paragraph.text,
    })),
    sourceFingerprint: record.sourceFingerprint,
    updatedAtMs: record.updatedAtMs,
  };
}

/** Parses a version 3 record or throws the corrupt failure for its schema (TR-122). */
function parseVersion3(value: unknown, key: string): StoredTranslationV3 {
  const parsed = StoredTranslationSchemaV3.safeParse(value);
  if (!parsed.success) {
    throw new StorageError('corrupt', key, 'corrupt stored value', {
      detail: issueDetail(parsed.error),
    });
  }
  return parsed.data;
}

/** Parses a version 4 record or throws the corrupt failure for its schema (TR-122). */
function parseVersion4(value: unknown, key: string): StoredTranslationV4 {
  const parsed = StoredTranslationSchemaV4.safeParse(value);
  if (!parsed.success) {
    throw new StorageError('corrupt', key, 'corrupt stored value', {
      detail: issueDetail(parsed.error),
    });
  }
  return parsed.data;
}

/**
 * Parses one stored episode record, migrating a valid version 3 or version 4
 * record in memory to version 5 (TR-122). A malformed legacy record, an
 * unknown, future or malformed version, and versions 1 and 2 read as corrupt;
 * the stored value is not rewritten.
 */
function parseEpisodeRecord(value: unknown, key: string): StoredTranslation {
  const version = versionOf(value);
  if (version === 3) {
    return migrateV4ToV5(migrateV3ToV4(parseVersion3(value, key)));
  }
  if (version === 4) {
    return migrateV4ToV5(parseVersion4(value, key));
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
 * Reads one episode record, migrates a version 3 or version 4 record in
 * memory, and checks that it names its key (TR-26, TR-122). A record under another
 * key is corrupt, and is not deleted.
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
 * is a corrupt StorageError; a valid version 3 or version 4 record migrates on
 * read to version 5 (TR-23, TR-122).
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
