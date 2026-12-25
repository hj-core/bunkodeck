import { StorageError } from '@/domain/failure';
import type { ProviderId } from '@/domain/provider';
import {
  API_KEY_MIN_LENGTH,
  apiKeyRecordKey,
  isValidKeyHint,
  keyHintOf,
  keyHintRecordKey,
  SETTINGS_KEY,
  type SettingsStore,
} from '@/domain/settings';
import { KeyHintSchema, SettingsSchema } from '@/schemas/records';
import type { StorageArea } from './area';
import { parseStored, readRecord } from './record';

/** A corrupt stored record, with its sanitized detail. */
function corruptStored(recordKey: string, detail: string): StorageError {
  return new StorageError('corrupt', recordKey, 'corrupt stored value', { detail });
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
      const hint = keyHintOf(key);
      await area.set({ [apiKeyRecordKey(provider)]: key, [keyHintRecordKey(provider)]: hint });
    },
    deleteKey: (provider) => area.remove([apiKeyRecordKey(provider), keyHintRecordKey(provider)]),
    async readKeyHint(provider) {
      const key = keyHintRecordKey(provider);
      const values = await area.get([key]);
      const value = values[key];
      return value === undefined ? keyHintOf(null) : parseStored(KeyHintSchema, value, key);
    },
    async deriveKeyHint(provider) {
      const keyRecord = apiKeyRecordKey(provider);
      const values = await area.get([keyRecord]);
      const value = values[keyRecord];
      if (value === undefined) {
        return keyHintOf(null);
      }
      if (typeof value !== 'string') {
        throw corruptStored(keyRecord, 'value: invalid_type');
      }
      const hint = keyHintOf(value);
      if (!isValidKeyHint(hint)) {
        throw corruptStored(keyRecord, 'value: too_small');
      }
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
  if (value.length < API_KEY_MIN_LENGTH) {
    throw corruptStored(key, 'value: too_small');
  }
  return value;
}
