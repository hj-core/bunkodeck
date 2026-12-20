import type { ProviderId } from '@/domain/provider';
import { KEY_HINT_RECORD_VERSION, type KeyHint, type SettingsStore } from '@/domain/settings';
import { StorageError } from '@/domain/storage';
import { apiKeyRecordKey, keyHintRecordKey, SETTINGS_KEY } from '@/pipeline/record-key';
import type { StorageArea } from './area';
import { parseStored, readRecord } from './record';
import { KeyHintSchema, SettingsSchema } from './schemas';

/** A corrupt stored record, with its sanitized detail. */
function corruptStored(recordKey: string, detail: string): StorageError {
  return new StorageError('corrupt', recordKey, 'corrupt stored value', { detail });
}

/** The hint of no saved key. */
function absentHint(): KeyHint {
  return { version: KEY_HINT_RECORD_VERSION, present: false, last4: '' };
}

/**
 * Creates the SettingsStore over a StorageArea. A full key is written and
 * deleted here but never returned: the port exposes only the hint (TR-24).
 */
export function createSettingsStore(area: StorageArea): SettingsStore {
  return {
    read: () => readRecord(area, SETTINGS_KEY, SettingsSchema),
    write: (settings) => area.set({ [SETTINGS_KEY]: settings }),
    async writeKey(provider, key) {
      const hint: KeyHint = {
        version: KEY_HINT_RECORD_VERSION,
        present: true,
        last4: key.slice(-4),
      };
      await area.set({ [apiKeyRecordKey(provider)]: key, [keyHintRecordKey(provider)]: hint });
    },
    deleteKey: (provider) => area.remove([apiKeyRecordKey(provider), keyHintRecordKey(provider)]),
    async readKeyHint(provider) {
      const key = keyHintRecordKey(provider);
      const values = await area.get([key]);
      const value = values[key];
      return value === undefined ? absentHint() : parseStored(KeyHintSchema, value, key);
    },
    async healKeyHint(provider) {
      const keyRecord = apiKeyRecordKey(provider);
      const values = await area.get([keyRecord]);
      const value = values[keyRecord];
      if (value === undefined) {
        return absentHint();
      }
      if (typeof value !== 'string') {
        throw corruptStored(keyRecord, 'value: invalid_type');
      }
      if (value.length < 4) {
        throw corruptStored(keyRecord, 'value: too_small');
      }
      const hint: KeyHint = {
        version: KEY_HINT_RECORD_VERSION,
        present: true,
        last4: value.slice(-4),
      };
      try {
        await area.set({ [keyHintRecordKey(provider)]: hint });
      } catch {
        // Best effort: the derived hint is returned even when it cannot be stored.
      }
      return hint;
    },
  };
}

/**
 * Reads one provider's full API key. Only the service worker's provider path
 * calls it; every other context reads the hint (TR-24).
 */
export async function readApiKey(area: StorageArea, provider: ProviderId): Promise<string | null> {
  const key = apiKeyRecordKey(provider);
  const values = await area.get([key]);
  const value = values[key];
  if (value === undefined) {
    return null;
  }
  if (typeof value !== 'string') {
    throw corruptStored(key, 'value: invalid_type');
  }
  if (value === '') {
    throw corruptStored(key, 'value: too_small');
  }
  return value;
}
