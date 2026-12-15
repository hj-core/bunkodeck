import { StorageError } from '@/domain/errors';
import type { SettingsStore } from '@/domain/ports';
import type { KeyHint, ProviderId } from '@/domain/types';
import { apiKeyRecordKey, keyHintRecordKey, SETTINGS_KEY } from '@/pipeline/record-key';
import type { StorageArea } from './area';
import { parseStored, readRecord } from './record';
import { KeyHintSchema, SettingsSchema } from './schemas';

/**
 * Creates the SettingsStore over a StorageArea. A full key is written and
 * deleted here but never returned: the port exposes only the hint (TR-24).
 */
export function createSettingsStore(area: StorageArea): SettingsStore {
  return {
    read: () => readRecord(area, SETTINGS_KEY, SettingsSchema),
    write: (settings) => area.set({ [SETTINGS_KEY]: settings }),
    async writeKey(provider, key) {
      const hint: KeyHint = { version: 1, present: true, last4: key.slice(-4) };
      await area.set({ [apiKeyRecordKey(provider)]: key, [keyHintRecordKey(provider)]: hint });
    },
    deleteKey: (provider) => area.remove([apiKeyRecordKey(provider), keyHintRecordKey(provider)]),
    async readKeyHint(provider) {
      const key = keyHintRecordKey(provider);
      const values = await area.get([key]);
      const value = values[key];
      return value === undefined
        ? { version: 1, present: false, last4: '' }
        : parseStored(KeyHintSchema, value);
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
  if (typeof value !== 'string' || value === '') {
    throw new StorageError('corrupt', 'corrupt stored value');
  }
  return value;
}
