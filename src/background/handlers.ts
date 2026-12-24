import type { CatalogStore } from '@/domain/catalog';
import type { ProviderId } from '@/domain/provider';
import type { KeyHint, SettingsStore } from '@/domain/settings';
import type { StorageUsageStore } from '@/domain/storage';
import { StorageError } from '@/domain/storage';
import type { EpisodeStore } from '@/domain/translation';
import { TranslationError } from '@/domain/translation';
import type { BadgeState, WorkerReply, WorkerRequest } from '@/messaging/protocol';
import { WorkerRequestSchema } from '@/messaging/protocol';
import type { ProviderGateway } from '@/providers/registry';

/** The stores and services a message can reach. */
export interface MessageDeps {
  settings: SettingsStore;
  catalogs: CatalogStore;
  episodes: EpisodeStore;
  usage: StorageUsageStore;
  providers: ProviderGateway;
  /** Opens the options page, which a content script cannot do itself. */
  openOptions: () => Promise<void>;
  /** Sets the toolbar badge of one tab (TR-45). */
  setBadge: (state: BadgeState, tabId?: number) => Promise<void>;
}

/** Translates one batch and turns a failure into its reply (TR-20, TR-35). */
async function handleTranslateBatch(
  { requestId, model, messages }: Extract<WorkerRequest, { type: 'translateBatch' }>,
  providers: ProviderGateway,
): Promise<WorkerReply> {
  try {
    const reply = await providers.translate({ requestId, model, messages });
    return { type: 'batch', requestId, translations: reply.translations };
  } catch (error) {
    if (error instanceof TranslationError) {
      return { type: 'batchError', requestId, code: error.code, message: error.message };
    }
    if (error instanceof StorageError) {
      throw error;
    }
    return { type: 'batchError', requestId, code: 'provider', message: 'translation failed' };
  }
}

/** Reads a key hint, deriving a corrupt one in the worker (TR-24). */
async function readOrDeriveHint(settings: SettingsStore, provider: ProviderId): Promise<KeyHint> {
  try {
    return await settings.readKeyHint(provider);
  } catch (error) {
    if (error instanceof StorageError && error.code === 'corrupt') {
      return settings.deriveKeyHint(provider);
    }
    throw error;
  }
}

/** Turns a model-list failure into its typed reply, preserving the storage error (TR-06, TR-21). */
async function handleListModels(
  provider: ProviderId,
  providers: ProviderGateway,
): Promise<WorkerReply> {
  try {
    return { type: 'models', models: await providers.listModels(provider) };
  } catch (error) {
    if (error instanceof StorageError) {
      throw error;
    }
    if (error instanceof TranslationError) {
      return { type: 'modelsError', code: error.code };
    }
    return { type: 'modelsError', code: 'provider' };
  }
}

/**
 * Routes one message to its store or service and returns the reply, or
 * undefined when the message is not a valid request (TR-06, TR-32).
 */
export async function handleMessage(
  message: unknown,
  deps: MessageDeps,
  tabId?: number,
): Promise<WorkerReply | undefined> {
  const parsed = WorkerRequestSchema.safeParse(message);
  if (!parsed.success) {
    return undefined;
  }
  try {
    return await route(parsed.data, deps, tabId);
  } catch (error) {
    if (error instanceof StorageError) {
      return { type: 'storageError', failure: error.failure };
    }
    throw error;
  }
}

/** Routes one parsed request to its store or service. */
async function route(
  request: WorkerRequest,
  deps: MessageDeps,
  tabId?: number,
): Promise<WorkerReply> {
  switch (request.type) {
    case 'translateBatch':
      return handleTranslateBatch(request, deps.providers);
    case 'cancel':
      deps.providers.cancel(request.requestId);
      return { type: 'cancelled', requestId: request.requestId };
    case 'readSettings':
      return { type: 'settings', settings: await deps.settings.read() };
    case 'saveSettings':
      await deps.settings.write(request.settings);
      return { type: 'ack' };
    case 'saveKey':
      await deps.settings.writeKey(request.provider, request.key);
      deps.providers.clearModels(request.provider);
      return { type: 'ack' };
    case 'deleteKey':
      await deps.settings.deleteKey(request.provider);
      deps.providers.clearModels(request.provider);
      return { type: 'ack' };
    case 'readKeyHint':
      return {
        type: 'keyHint',
        hint: await readOrDeriveHint(deps.settings, request.provider),
      };
    case 'readCatalog':
      return {
        type: 'catalog',
        catalog: await deps.catalogs.read(request.site, request.workId),
      };
    case 'salvageCatalog':
      return {
        type: 'salvagedCatalog',
        repair: await deps.catalogs.readForRepair(request.site, request.workId),
      };
    case 'readCatalogRaw': {
      const value = await deps.catalogs.readRaw(request.site, request.workId);
      return { type: 'rawCatalog', text: value === undefined ? null : JSON.stringify(value) };
    }
    case 'listCatalogs':
      return { type: 'catalogs', catalogs: await deps.catalogs.list() };
    case 'saveCatalog':
      await deps.catalogs.write(request.catalog);
      return { type: 'ack' };
    case 'deleteCatalog':
      await deps.catalogs.delete(request.site, request.workId);
      return { type: 'ack' };
    case 'clearTranslations':
      await deps.episodes.clear(request.cutoffMs);
      return { type: 'ack' };
    case 'readStorageUsage': {
      const usage = await deps.usage.read();
      return { type: 'storageUsage', usedBytes: usage.usedBytes, allowedBytes: usage.allowedBytes };
    }
    case 'listProviders':
      return { type: 'providers', providers: deps.providers.list().map((entry) => entry.id) };
    case 'listModels':
      return handleListModels(request.provider, deps.providers);
    case 'openOptions':
      await deps.openOptions();
      return { type: 'ack' };
    case 'setBadge':
      await deps.setBadge(request.state, tabId);
      return { type: 'ack' };
  }
}
