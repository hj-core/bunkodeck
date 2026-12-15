import type { CatalogStore, EpisodeStore, SettingsStore } from '@/domain/ports';
import type { ProviderGateway } from '@/providers/registry';
import type { Reply } from './protocol';
import { RequestSchema } from './protocol';

/** The stores and services a message can reach. */
export interface MessageDeps {
  settings: SettingsStore;
  catalogs: CatalogStore;
  episodes: EpisodeStore;
  providers: ProviderGateway;
}

/**
 * Routes one message to its store or service and returns the reply, or
 * undefined when the message is not a valid request (TR-06, TR-32).
 */
export async function handleMessage(
  message: unknown,
  deps: MessageDeps,
): Promise<Reply | undefined> {
  const parsed = RequestSchema.safeParse(message);
  if (!parsed.success) {
    return undefined;
  }
  const request = parsed.data;
  switch (request.type) {
    case 'readSettings':
      return { type: 'settings', settings: await deps.settings.read() };
    case 'saveSettings':
      await deps.settings.write(request.settings);
      return { type: 'ack' };
    case 'saveKey':
      await deps.settings.writeKey(request.provider, request.key);
      return { type: 'ack' };
    case 'deleteKey':
      await deps.settings.deleteKey(request.provider);
      return { type: 'ack' };
    case 'readKeyHint':
      return { type: 'keyHint', hint: await deps.settings.readKeyHint(request.provider) };
    case 'readCatalog':
      return { type: 'catalog', catalog: await deps.catalogs.read(request.workId) };
    case 'saveCatalog':
      await deps.catalogs.write(request.catalog);
      return { type: 'ack' };
    case 'deleteCatalog':
      await deps.catalogs.delete(request.workId);
      return { type: 'ack' };
    case 'readTranslations':
      return { type: 'translations', translations: await deps.episodes.listTranslations() };
    case 'clearTranslations':
      await deps.episodes.clear();
      return { type: 'ack' };
    case 'listProviders':
      return { type: 'providers', providers: deps.providers.list().map((entry) => entry.id) };
    case 'listModels':
      return { type: 'models', models: await deps.providers.listModels(request.provider) };
  }
}
