import type { CatalogStore } from '@/domain/catalog';
import {
  type Failure,
  type ModelListProviderErrorCode,
  ProviderError,
  type ProviderErrorCode,
  type ProviderFailure,
  StorageError,
} from '@/domain/failure';
import { type KeyId, type ProviderId, providerIdsOfKey } from '@/domain/provider';
import type { KeyHint, SettingsStore } from '@/domain/settings';
import type { StorageUsageStore } from '@/domain/storage';
import type { EpisodeStore } from '@/domain/translation';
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

/** Converts a low-level provider error at the message boundary (TR-53, TR-54). */
function providerCause<Code extends ProviderErrorCode>(
  error: ProviderError,
  code: Code,
): ProviderFailure<Code> {
  return error.retryAfterMs === undefined
    ? { source: 'provider', code }
    : { source: 'provider', code, retryAfterMs: error.retryAfterMs };
}

/** Maps a provider code into the model-list subset, which excludes `refused` (TR-21, TR-53). */
function modelListCode(code: ProviderErrorCode): ModelListProviderErrorCode {
  return code === 'refused' ? 'provider' : code;
}

/** The concept failure of one request's storage error (TR-54). */
function storageFailureOf(request: WorkerRequest, error: StorageError): Failure {
  switch (request.type) {
    case 'translateBatch':
      return { concept: 'translation', cause: error.failure };
    case 'listModels':
      return {
        concept: 'model-list',
        subject: { provider: request.provider },
        cause: error.failure,
      };
    case 'saveKey':
    case 'deleteKey':
    case 'readKeyHint':
      return { concept: 'key', subject: { keyId: request.keyId }, cause: error.failure };
    case 'readSettings':
    case 'saveSettings':
      return { concept: 'settings', cause: error.failure };
    case 'readCatalog':
    case 'salvageCatalog':
    case 'readCatalogRaw':
    case 'deleteCatalog':
      return {
        concept: 'catalog',
        subject: { site: request.site, workId: request.workId },
        cause: error.failure,
      };
    case 'saveCatalog':
      return {
        concept: 'catalog',
        subject: { site: request.catalog.site, workId: request.catalog.workId },
        cause: error.failure,
      };
    case 'listCatalogs':
      // A list covers every work and has no single catalog subject (TR-53, TR-54).
      return { concept: 'storage', cause: error.failure };
    case 'clearTranslations':
    case 'readStorageUsage':
      return { concept: 'storage', cause: error.failure };
    case 'cancel':
    case 'listProviders':
    case 'openOptions':
    case 'setBadge':
      return { concept: 'storage', cause: error.failure };
  }
}

/** Translates one batch and turns a provider failure into its reply (TR-20, TR-35, TR-54). */
async function handleTranslateBatch(
  { requestId, model, messages }: Extract<WorkerRequest, { type: 'translateBatch' }>,
  providers: ProviderGateway,
): Promise<WorkerReply> {
  try {
    const reply = await providers.translate({ requestId, model, messages });
    return { type: 'batch', requestId, translations: reply.translations };
  } catch (error) {
    if (error instanceof ProviderError) {
      return {
        type: 'failure',
        requestId,
        failure: { concept: 'translation', cause: providerCause(error, error.code) },
      };
    }
    if (error instanceof StorageError) {
      throw error;
    }
    return {
      type: 'failure',
      requestId,
      failure: { concept: 'translation', cause: { source: 'provider', code: 'provider' } },
    };
  }
}

/** Reads a key hint, deriving a corrupt one in the worker (TR-24). */
async function readOrDeriveHint(settings: SettingsStore, keyId: KeyId): Promise<KeyHint> {
  try {
    return await settings.readKeyHint(keyId);
  } catch (error) {
    if (error instanceof StorageError && error.code === 'corrupt') {
      return settings.deriveKeyHint(keyId);
    }
    throw error;
  }
}

/** Clears the cached model lists of every provider a key identity serves (TR-21, TR-37). */
function clearKeyModels(providers: ProviderGateway, keyId: KeyId): void {
  for (const provider of providerIdsOfKey(keyId)) {
    providers.clearModels(provider);
  }
}

/** Turns a model-list failure into its concept failure reply (TR-06, TR-21, TR-54). */
async function handleListModels(
  provider: ProviderId,
  providers: ProviderGateway,
  refresh: boolean,
): Promise<WorkerReply> {
  try {
    return {
      type: 'models',
      models: await providers.listModels(provider, refresh ? { refresh: true } : undefined),
    };
  } catch (error) {
    if (error instanceof StorageError) {
      throw error;
    }
    if (error instanceof ProviderError) {
      return {
        type: 'failure',
        failure: {
          concept: 'model-list',
          subject: { provider },
          cause: providerCause(error, modelListCode(error.code)),
        },
      };
    }
    return {
      type: 'failure',
      failure: {
        concept: 'model-list',
        subject: { provider },
        cause: { source: 'provider', code: 'provider' },
      },
    };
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
  const request = parsed.data;
  try {
    return await route(request, deps, tabId);
  } catch (error) {
    if (error instanceof StorageError) {
      const failure = storageFailureOf(request, error);
      return request.type === 'translateBatch'
        ? { type: 'failure', requestId: request.requestId, failure }
        : { type: 'failure', failure };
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
      await deps.settings.writeKey(request.keyId, request.key);
      clearKeyModels(deps.providers, request.keyId);
      return { type: 'ack' };
    case 'deleteKey':
      await deps.settings.deleteKey(request.keyId);
      clearKeyModels(deps.providers, request.keyId);
      return { type: 'ack' };
    case 'readKeyHint':
      return {
        type: 'keyHint',
        hint: await readOrDeriveHint(deps.settings, request.keyId),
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
      return handleListModels(request.provider, deps.providers, request.refresh === true);
    case 'openOptions':
      await deps.openOptions();
      return { type: 'ack' };
    case 'setBadge':
      await deps.setBadge(request.state, tabId);
      return { type: 'ack' };
  }
}
