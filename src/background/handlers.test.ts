import { expect, test } from 'vitest';
import type { Catalog } from '@/domain/catalog';
import { ProviderError, StorageError } from '@/domain/failure';
import type { Settings } from '@/domain/settings';
import type { StoredTranslation } from '@/domain/translation';
import { OPENCODE_GO_PROFILE, OPENCODE_ZEN_PROFILE } from '@/providers/opencode';
import type { ProviderGateway } from '@/providers/registry';
import { createCatalogStore } from '@/storage/catalogs';
import { createEpisodeStore } from '@/storage/episodes';
import { memoryArea } from '@/storage/memory-area.fixture';
import { createSettingsStore } from '@/storage/settings';
import { createStorageUsageStore } from '@/storage/usage';
import type { MessageDeps } from './handlers';
import { handleMessage } from './handlers';

const settings: Settings = {
  version: 2,
  view: 'bilingual',
  activeModel: { provider: 'opencode-zen', model: 'm1' },
  defaultStyle: '預設風格',
};

const catalog: Catalog = {
  version: 3,
  site: 'kakuyomu',
  workId: '101',
  name: 'テスト作品',
  style: null,
  terms: [],
  notes: null,
  updatedAtMs: 1,
};

const translation: StoredTranslation = {
  version: 5,
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  translatedBy: { provider: 'opencode-zen', model: 'm1' },
  episodeTitle: '訳題',
  paragraphs: [{ id: '202:body:0', text: '訳文' }],
  sourceFingerprint: 'a1b2c3d4e5f60718',
  updatedAtMs: 1,
};

/** Dependencies over an area, with a recorded provider gateway. */
function createMessageDeps(area = memoryArea()): MessageDeps & {
  modelCalls: string[];
  modelClears: string[];
  cancels: string[];
  badges: string[];
} {
  const modelCalls: string[] = [];
  const modelClears: string[] = [];
  const cancels: string[] = [];
  const badges: string[] = [];
  const providers: ProviderGateway = {
    list: () => [OPENCODE_GO_PROFILE, OPENCODE_ZEN_PROFILE],
    listModels(provider) {
      modelCalls.push(provider);
      return Promise.resolve(['m1', 'm2']);
    },
    clearModels(provider) {
      modelClears.push(provider);
    },
    translate() {
      return Promise.resolve({ translations: [{ id: '202:body:0', text: '訳文' }] });
    },
    cancel(requestId) {
      cancels.push(requestId);
    },
  };
  return {
    modelCalls,
    modelClears,
    cancels,
    badges,
    settings: createSettingsStore(area),
    catalogs: createCatalogStore(area),
    episodes: createEpisodeStore(area),
    usage: createStorageUsageStore(area),
    providers,
    setBadge(state, tabId) {
      badges.push(`${state}:${String(tabId)}`);
      return Promise.resolve();
    },
  };
}

// TR-06, TR-07, TR-88: a batch routes to the provider and its translations return.
test('TestHandleMessage_TranslateBatch_Routed_Translations', async () => {
  await expect(
    handleMessage(
      {
        type: 'translateBatch',
        requestId: 'r1',
        model: { provider: 'opencode-go', model: 'm1' },
        messages: [{ role: 'user', content: '原文' }],
      },
      createMessageDeps(),
    ),
  ).resolves.toEqual({
    type: 'batch',
    requestId: 'r1',
    translations: [{ id: '202:body:0', text: '訳文' }],
  });
});

// TR-06, TR-35, TR-53, TR-54, TR-88, TR-102: a provider error replies with its concept failure and request ID, not the message.
test('TestHandleMessage_ProviderError_Replied_Failure', async () => {
  const messageDeps = createMessageDeps();
  messageDeps.providers = {
    ...messageDeps.providers,
    translate: () => Promise.reject(new ProviderError('rate-limit', 'rate limited')),
  };
  await expect(
    handleMessage(
      {
        type: 'translateBatch',
        requestId: 'r1',
        model: { provider: 'opencode-go', model: 'm1' },
        messages: [{ role: 'user', content: '原文' }],
      },
      messageDeps,
    ),
  ).resolves.toEqual({
    type: 'failure',
    requestId: 'r1',
    failure: {
      concept: 'translation',
      cause: { source: 'provider', code: 'rate-limit' },
    },
  });
});

// TR-35, TR-53: a failure reply carries no provider message, key or novel text.
test('TestHandleMessage_ProviderErrorWithSecret_Replied_NoLeak', async () => {
  const messageDeps = createMessageDeps();
  messageDeps.providers = {
    ...messageDeps.providers,
    translate: () =>
      Promise.reject(new ProviderError('provider', 'failed with sk-secret-1234 and 原文')),
  };
  const reply = await handleMessage(
    {
      type: 'translateBatch',
      requestId: 'r1',
      model: { provider: 'opencode-go', model: 'm1' },
      messages: [{ role: 'user', content: '原文' }],
    },
    messageDeps,
  );
  expect(JSON.stringify(reply)).not.toContain('sk-secret-1234');
  expect(JSON.stringify(reply)).not.toContain('原文');
  expect(JSON.stringify(reply)).not.toContain('failed with');
});

// TR-06, TR-07, TR-83: a cancel routes to the provider.
test('TestHandleMessage_Cancel_Routed_Cancelled', async () => {
  const messageDeps = createMessageDeps();
  await expect(handleMessage({ type: 'cancel', requestId: 'r1' }, messageDeps)).resolves.toEqual({
    type: 'cancelled',
    requestId: 'r1',
  });
  expect(messageDeps.cancels).toEqual(['r1']);
});

// TR-06: a settings read routes to the store.
test('TestHandleMessage_ReadSettings_Routed_Settings', async () => {
  const area = memoryArea({ settings });
  await expect(handleMessage({ type: 'readSettings' }, createMessageDeps(area))).resolves.toEqual({
    type: 'settings',
    settings,
  });
});

// TR-06: a settings write routes to the store.
test('TestHandleMessage_SaveSettings_Routed_Ack', async () => {
  const area = memoryArea();
  await expect(
    handleMessage({ type: 'saveSettings', settings }, createMessageDeps(area)),
  ).resolves.toEqual({
    type: 'ack',
  });
  expect(area.values.get('settings')).toEqual(settings);
});

// TR-06, TR-24, TR-67: a key save routes, and the hint reply never carries the key.
test('TestHandleMessage_SaveKey_Routed_HintWithoutKey', async () => {
  const messageDeps = createMessageDeps();
  await handleMessage({ type: 'saveKey', keyId: 'opencode', key: 'sk-secret-1234' }, messageDeps);
  const reply = await handleMessage({ type: 'readKeyHint', keyId: 'opencode' }, messageDeps);
  expect(reply).toEqual({
    type: 'keyHint',
    hint: { version: 1, present: true, last4: '1234' },
  });
  expect(JSON.stringify(reply)).not.toContain('sk-secret-1234');
});

// TR-24, TR-66: a corrupt hint is derived from the key record in the worker.
test('TestHandleMessage_ReadKeyHint_CorruptHint_Derived', async () => {
  const area = memoryArea({
    'key:opencode': 'sk-secret-1234',
    'keyHint:opencode': { version: 1 },
  });
  await expect(
    handleMessage({ type: 'readKeyHint', keyId: 'opencode' }, createMessageDeps(area)),
  ).resolves.toEqual({
    type: 'keyHint',
    hint: { version: 1, present: true, last4: '1234' },
  });
  expect(area.values.get('keyHint:opencode')).toEqual({
    version: 1,
    present: true,
    last4: '1234',
  });
});

// TR-24, TR-66: a corrupt hint with no key heals by writing the absent hint.
test('TestHandleMessage_ReadKeyHint_CorruptHintAbsentKey_HealedAbsentHint', async () => {
  const area = memoryArea({ 'keyHint:opencode': { version: 1 } });
  await expect(
    handleMessage({ type: 'readKeyHint', keyId: 'opencode' }, createMessageDeps(area)),
  ).resolves.toEqual({
    type: 'keyHint',
    hint: { version: 1, present: false, last4: '' },
  });
  expect(area.values.get('keyHint:opencode')).toEqual({
    version: 1,
    present: false,
    last4: '',
  });
});

// TR-44, TR-53, TR-54, TR-88: a corrupt key record returns the key concept failure with its record.
test('TestHandleMessage_CorruptKeyRecord_Replied_KeyFailure', async () => {
  const area = memoryArea({ 'key:opencode': 42, 'keyHint:opencode': { version: 1 } });
  await expect(
    handleMessage({ type: 'readKeyHint', keyId: 'opencode' }, createMessageDeps(area)),
  ).resolves.toEqual({
    type: 'failure',
    failure: {
      concept: 'key',
      subject: { keyId: 'opencode' },
      cause: {
        source: 'storage',
        code: 'corrupt',
        recordKey: 'key:opencode',
        detail: 'value: invalid_type',
      },
    },
  });
});

// TR-44, TR-53, TR-54, TR-88: a settings write failure replies with the settings concept failure.
test('TestHandleMessage_SaveSettingsWriteRejected_Replied_SettingsFailure', async () => {
  const area = memoryArea();
  area.set = () => Promise.reject(new StorageError('quota', 'settings', 'storage quota exceeded'));
  await expect(
    handleMessage({ type: 'saveSettings', settings }, createMessageDeps(area)),
  ).resolves.toEqual({
    type: 'failure',
    failure: {
      concept: 'settings',
      cause: { source: 'storage', code: 'quota', recordKey: 'settings', detail: null },
    },
  });
});

// FR-TRANS-08, TR-07, TR-54, TR-83: a cancelled translation replies cancelled, not a failure.
test('TestHandleMessage_CancelledTranslation_PromiseRejected_RepliedCancelled', async () => {
  const messageDeps = createMessageDeps();
  messageDeps.providers = {
    ...messageDeps.providers,
    translate: () => Promise.reject(new DOMException('aborted', 'AbortError')),
  };
  await expect(
    handleMessage(
      {
        type: 'translateBatch',
        requestId: 'r1',
        model: { provider: 'opencode-go', model: 'm1' },
        messages: [{ role: 'user', content: '原文' }],
      },
      messageDeps,
    ),
  ).resolves.toEqual({
    type: 'cancelled',
    requestId: 'r1',
  });
});

// TR-44, TR-53, TR-54, TR-88: a key-record storage failure during a batch is a translation concept failure.
test('TestHandleMessage_BatchStorageError_Replied_TranslationFailure', async () => {
  const messageDeps = createMessageDeps();
  messageDeps.providers = {
    ...messageDeps.providers,
    translate: () =>
      Promise.reject(new StorageError('corrupt', 'key:opencode', 'corrupt stored value')),
  };
  await expect(
    handleMessage(
      {
        type: 'translateBatch',
        requestId: 'r1',
        model: { provider: 'opencode-go', model: 'm1' },
        messages: [{ role: 'user', content: '原文' }],
      },
      messageDeps,
    ),
  ).resolves.toEqual({
    type: 'failure',
    requestId: 'r1',
    failure: {
      concept: 'translation',
      cause: {
        source: 'storage',
        code: 'corrupt',
        recordKey: 'key:opencode',
        detail: null,
      },
    },
  });
});

// TR-44, TR-53, TR-54, TR-88: a corrupt catalog read replies with the catalog concept and its subject.
test('TestHandleMessage_CorruptCatalog_Replied_CatalogFailure', async () => {
  const area = memoryArea({ 'catalog:kakuyomu:101': { ...catalog, version: 2 } });
  await expect(
    handleMessage(
      { type: 'readCatalog', site: 'kakuyomu', workId: '101' },
      createMessageDeps(area),
    ),
  ).resolves.toEqual({
    type: 'failure',
    failure: {
      concept: 'catalog',
      subject: { site: 'kakuyomu', workId: '101' },
      cause: {
        source: 'storage',
        code: 'corrupt',
        recordKey: 'catalog:kakuyomu:101',
        detail: 'version: invalid_value',
      },
    },
  });
});

// TR-53, TR-54, TR-87, TR-88: a catalog list failure has no single catalog subject and uses the catalog concept.
test('TestHandleMessage_ListCatalogsFailure_Replied_CatalogFailure', async () => {
  const area = memoryArea();
  area.keys = () => Promise.reject(new StorageError('unavailable', 'storage', 'unavailable'));
  await expect(handleMessage({ type: 'listCatalogs' }, createMessageDeps(area))).resolves.toEqual({
    type: 'failure',
    failure: {
      concept: 'catalog',
      cause: { source: 'storage', code: 'unavailable', recordKey: 'storage', detail: null },
    },
  });
});

// TR-53, TR-54, TR-88: a clear failure uses the storage concept.
test('TestHandleMessage_ClearTranslationsFailure_Replied_StorageFailure', async () => {
  const area = memoryArea();
  area.keys = () => Promise.reject(new StorageError('unavailable', 'storage', 'unavailable'));
  await expect(
    handleMessage({ type: 'clearTranslations' }, createMessageDeps(area)),
  ).resolves.toEqual({
    type: 'failure',
    failure: {
      concept: 'storage',
      cause: { source: 'storage', code: 'unavailable', recordKey: 'storage', detail: null },
    },
  });
});

// TR-53, TR-54, TR-88: a storage usage read failure uses the storage concept.
test('TestHandleMessage_StorageUsageFailure_Replied_StorageFailure', async () => {
  const area = memoryArea();
  area.getBytesInUse = () =>
    Promise.reject(new StorageError('unavailable', 'storage', 'unavailable'));
  await expect(
    handleMessage({ type: 'readStorageUsage' }, createMessageDeps(area)),
  ).resolves.toEqual({
    type: 'failure',
    failure: {
      concept: 'storage',
      cause: { source: 'storage', code: 'unavailable', recordKey: 'storage', detail: null },
    },
  });
});

// TR-06, TR-37, TR-80: a key delete routes and removes the key.
test('TestHandleMessage_DeleteKey_Routed_KeyRemoved', async () => {
  const area = memoryArea();
  const messageDeps = createMessageDeps(area);
  await handleMessage({ type: 'saveKey', keyId: 'opencode', key: 'sk-secret-1234' }, messageDeps);
  await expect(
    handleMessage({ type: 'deleteKey', keyId: 'opencode' }, messageDeps),
  ).resolves.toEqual({ type: 'ack' });
  expect([...area.values.keys()]).toEqual([]);
});

// TR-37, TR-63, TR-118: a key save or delete drops the cached model lists.
test('TestHandleMessage_KeySavedThenDeleted_Cleared_ModelsTwice', async () => {
  const messageDeps = createMessageDeps();
  await handleMessage({ type: 'saveKey', keyId: 'opencode', key: 'sk-secret-1234' }, messageDeps);
  await handleMessage({ type: 'deleteKey', keyId: 'opencode' }, messageDeps);
  expect(messageDeps.modelClears).toEqual([
    'opencode-go',
    'opencode-zen',
    'opencode-go',
    'opencode-zen',
  ]);
});

// FR-KEY-01, TR-37, TR-63, TR-118: a Gemini key save or delete clears only the Gemini model cache.
test('TestHandleMessage_GeminiKeySavedThenDeleted_Cleared_GeminiOnly', async () => {
  const messageDeps = createMessageDeps();
  await handleMessage({ type: 'saveKey', keyId: 'gemini', key: 'sk-secret-1234' }, messageDeps);
  await handleMessage({ type: 'deleteKey', keyId: 'gemini' }, messageDeps);
  expect(messageDeps.modelClears).toEqual(['gemini', 'gemini']);
});

// FR-KEY-01, FR-KEY-08, TR-22, TR-24, TR-37, TR-63, TR-118: a Vercel key save and delete clear only the Vercel cache and its hint never carries the key.
test('TestHandleMessage_VercelKeySavedThenDeleted_Cleared_VercelOnlyAndHint', async () => {
  const messageDeps = createMessageDeps();
  await handleMessage({ type: 'saveKey', keyId: 'vercel', key: 'sk-vercel-5678' }, messageDeps);
  const hint = await handleMessage({ type: 'readKeyHint', keyId: 'vercel' }, messageDeps);
  expect(hint).toEqual({
    type: 'keyHint',
    hint: { version: 1, present: true, last4: '5678' },
  });
  expect(JSON.stringify(hint)).not.toContain('sk-vercel-5678');
  await handleMessage({ type: 'deleteKey', keyId: 'vercel' }, messageDeps);
  expect(messageDeps.modelClears).toEqual(['vercel', 'vercel']);
  await expect(
    handleMessage({ type: 'readKeyHint', keyId: 'vercel' }, messageDeps),
  ).resolves.toEqual({
    type: 'keyHint',
    hint: { version: 1, present: false, last4: '' },
  });
});

// TR-06, TR-25, TR-46: a catalog read routes to the store.
test('TestHandleMessage_ReadCatalog_Routed_Catalog', async () => {
  const area = memoryArea({ 'catalog:kakuyomu:101': catalog });
  await expect(
    handleMessage(
      { type: 'readCatalog', site: 'kakuyomu', workId: '101' },
      createMessageDeps(area),
    ),
  ).resolves.toEqual({
    type: 'catalog',
    catalog,
  });
});

// TR-06, TR-81, TR-121: a catalog repair routes to the store.
test('TestHandleMessage_SalvageCatalog_Routed_Repair', async () => {
  const damaged = { ...catalog, name: '', terms: [['魔導', '魔法']], notes: '備註' };
  const area = memoryArea({ 'catalog:kakuyomu:101': damaged });
  await expect(
    handleMessage(
      { type: 'salvageCatalog', site: 'kakuyomu', workId: '101' },
      createMessageDeps(area),
    ),
  ).resolves.toEqual({
    type: 'salvagedCatalog',
    repair: { catalog: damaged, issues: ['name: blank'] },
  });
});

// TR-06, TR-52, TR-81: a raw catalog read routes to the store and returns its JSON text.
test('TestHandleMessage_ReadCatalogRaw_Routed_JSONText', async () => {
  const damaged = { version: 2, name: '作品' };
  const area = memoryArea({ 'catalog:kakuyomu:101': damaged });
  await expect(
    handleMessage(
      { type: 'readCatalogRaw', site: 'kakuyomu', workId: '101' },
      createMessageDeps(area),
    ),
  ).resolves.toEqual({ type: 'rawCatalog', text: JSON.stringify(damaged) });
  await expect(
    handleMessage(
      { type: 'readCatalogRaw', site: 'kakuyomu', workId: '102' },
      createMessageDeps(area),
    ),
  ).resolves.toEqual({ type: 'rawCatalog', text: null });
});

// TR-06, TR-25, TR-69: a catalog list routes to the store.
test('TestHandleMessage_ListCatalogs_Routed_Catalogs', async () => {
  const area = memoryArea({ 'catalog:kakuyomu:101': catalog });
  await expect(handleMessage({ type: 'listCatalogs' }, createMessageDeps(area))).resolves.toEqual({
    type: 'catalogs',
    catalogs: [catalog],
  });
});

// TR-06, TR-25, TR-81: a catalog save routes to the store.
test('TestHandleMessage_SaveCatalog_Routed_Ack', async () => {
  const area = memoryArea();
  await expect(
    handleMessage({ type: 'saveCatalog', catalog }, createMessageDeps(area)),
  ).resolves.toEqual({
    type: 'ack',
  });
  expect(area.values.get('catalog:kakuyomu:101')).toEqual(catalog);
});

// TR-06, TR-25, TR-52, TR-81: a catalog delete routes to the store.
test('TestHandleMessage_DeleteCatalog_Routed_Ack', async () => {
  const area = memoryArea({ 'catalog:kakuyomu:101': catalog });
  await expect(
    handleMessage(
      { type: 'deleteCatalog', site: 'kakuyomu', workId: '101' },
      createMessageDeps(area),
    ),
  ).resolves.toEqual({ type: 'ack' });
  expect(area.values.has('catalog:kakuyomu:101')).toBe(false);
});

// TR-06, TR-47, TR-82: a translations clear routes to the store.
test('TestHandleMessage_ClearTranslations_Routed_Cleared', async () => {
  const area = memoryArea({ 'translation:kakuyomu:101:202': translation, settings });
  await expect(
    handleMessage({ type: 'clearTranslations' }, createMessageDeps(area)),
  ).resolves.toEqual({
    type: 'ack',
  });
  expect([...area.values.keys()]).toEqual(['settings']);
});

// TR-06, TR-47, TR-82: a cutoff clear routes and keeps newer records.
test('TestHandleMessage_ClearTranslationsExplicitCutoff_Routed_OlderRemoved', async () => {
  const area = memoryArea({
    'translation:kakuyomu:101:202': { ...translation, updatedAtMs: 100 },
    'translation:kakuyomu:101:203': { ...translation, updatedAtMs: 300 },
    settings,
  });
  await expect(
    handleMessage({ type: 'clearTranslations', cutoffMs: 200 }, createMessageDeps(area)),
  ).resolves.toEqual({ type: 'ack' });
  expect([...area.values.keys()].sort()).toEqual(['settings', 'translation:kakuyomu:101:203']);
});

// TR-06, TR-82, FR-STOR-03: a storage usage read routes to the area.
test('TestHandleMessage_ReadStorageUsage_Routed_Usage', async () => {
  const area = memoryArea();
  area.getBytesInUse = () => Promise.resolve(1234);
  await expect(
    handleMessage({ type: 'readStorageUsage' }, createMessageDeps(area)),
  ).resolves.toEqual({
    type: 'storageUsage',
    usedBytes: 1234,
    allowedBytes: 10 * 1024 * 1024,
  });
});

// TR-06, TR-19: the provider list routes to the registry.
test('TestHandleMessage_ListProviders_Routed_ProviderIDs', async () => {
  await expect(handleMessage({ type: 'listProviders' }, createMessageDeps())).resolves.toEqual({
    type: 'providers',
    providers: ['opencode-go', 'opencode-zen'],
  });
});

// TR-06, TR-19, TR-63: a model list routes to the provider for the selected provider.
test('TestHandleMessage_ListModels_Routed_ProviderModels', async () => {
  const messageDeps = createMessageDeps();
  await expect(
    handleMessage({ type: 'listModels', provider: 'opencode-zen' }, messageDeps),
  ).resolves.toEqual({ type: 'models', models: ['m1', 'm2'] });
  expect(messageDeps.modelCalls).toEqual(['opencode-zen']);
});

// FR-KEY-07, TR-06, TR-63, TR-79, TR-117: a list refresh request forwards the refresh option.
test('TestHandleMessage_ListModelsRefresh_Routed_RefreshOption', async () => {
  const messageDeps = createMessageDeps();
  const calls: Array<{ provider: string; refresh: boolean | undefined }> = [];
  messageDeps.providers = {
    ...messageDeps.providers,
    listModels(provider, options) {
      calls.push({ provider, refresh: options?.refresh });
      return Promise.resolve(['m1']);
    },
  };
  await expect(
    handleMessage({ type: 'listModels', provider: 'opencode-go', refresh: true }, messageDeps),
  ).resolves.toEqual({ type: 'models', models: ['m1'] });
  expect(calls).toEqual([{ provider: 'opencode-go', refresh: true }]);
});

const listModelErrors: Array<[string, unknown, string]> = [
  ['InvalidKey', new ProviderError('invalid-key', 'x'), 'invalid-key'],
  ['RateLimit', new ProviderError('rate-limit', 'x'), 'rate-limit'],
  // `refused` is translation-only, so a list failure maps it to the generic provider code (TR-53, TR-137).
  ['Refused', new ProviderError('refused', 'x'), 'provider'],
  ['Unexpected', new Error('boom'), 'provider'],
];

// TR-06, TR-53, TR-64, TR-87: a model-list failure replies with its concept failure and provider subject.
test.each(listModelErrors)(
  'TestHandleMessage_ListModelsError%s_Rejected_ModelListFailure',
  async (_case, error, code) => {
    const messageDeps = createMessageDeps();
    messageDeps.providers = {
      ...messageDeps.providers,
      listModels: () => Promise.reject(error),
    };
    await expect(
      handleMessage({ type: 'listModels', provider: 'opencode-zen' }, messageDeps),
    ).resolves.toEqual({
      type: 'failure',
      failure: {
        concept: 'model-list',
        subject: { provider: 'opencode-zen' },
        cause: { source: 'provider', code },
      },
    });
  },
);

// TR-54, TR-64, TR-88, TR-135: a key-record storage failure during listModels keeps the model-list storage cause.
test('TestHandleMessage_ListModelsStorageError_Replied_ModelListFailure', async () => {
  const area = memoryArea({ 'key:opencode': 'sk-secret-1234' });
  const messageDeps = createMessageDeps(area);
  messageDeps.providers = {
    ...messageDeps.providers,
    listModels: () =>
      Promise.reject(
        new StorageError('corrupt', 'key:opencode', 'corrupt stored value', {
          detail: 'value: invalid_type',
        }),
      ),
  };
  await expect(
    handleMessage({ type: 'listModels', provider: 'opencode-go' }, messageDeps),
  ).resolves.toEqual({
    type: 'failure',
    failure: {
      concept: 'model-list',
      subject: { provider: 'opencode-go' },
      cause: {
        source: 'storage',
        code: 'corrupt',
        recordKey: 'key:opencode',
        detail: 'value: invalid_type',
      },
    },
  });
  expect(area.values.get('key:opencode')).toBe('sk-secret-1234');
});

// TR-06, TR-45: the badge request routes with the sender's tab.
test('TestHandleMessage_SetBadge_Routed_Ack', async () => {
  const messageDeps = createMessageDeps();
  await expect(
    handleMessage({ type: 'setBadge', state: 'stale' }, messageDeps, 7),
  ).resolves.toEqual({ type: 'ack' });
  expect(messageDeps.badges).toEqual(['stale:7']);
});
