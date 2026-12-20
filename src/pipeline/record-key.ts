import type { ProviderId } from '@/domain/provider';
import type { SiteId } from '@/domain/site';

/** The storage key of the settings record. */
export const SETTINGS_KEY = 'settings';

/** Derives the storage key of one provider's API key. */
export function apiKeyRecordKey(provider: ProviderId): string {
  return `key:${provider}`;
}

/** Derives the storage key of one provider's key hint. */
export function keyHintRecordKey(provider: ProviderId): string {
  return `keyHint:${provider}`;
}

/** The storage-key prefix of catalog records. */
export function catalogRecordPrefix(): string {
  return 'catalog:';
}

/** Derives the storage key of one novel's catalog. */
export function catalogRecordKey(site: SiteId, workId: string): string {
  return `${catalogRecordPrefix()}${site}:${workId}`;
}
