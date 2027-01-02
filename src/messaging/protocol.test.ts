import { expect, test } from 'vitest';
import {
  SessionReplySchema,
  SessionRequestSchema,
  WorkerReplySchema,
  WorkerRequestSchema,
} from './protocol';

const catalog = {
  version: 3,
  site: 'kakuyomu',
  workId: '101',
  name: 'テスト作品',
  style: null,
  terms: [],
  notes: null,
  updatedAtMs: 1,
};

const requests: Array<[string, unknown]> = [
  [
    'TranslateBatch',
    {
      type: 'translateBatch',
      requestId: 'r1',
      model: { provider: 'opencode-go', model: 'm1' },
      messages: [{ role: 'user', content: '原文' }],
    },
  ],
  ['Cancel', { type: 'cancel', requestId: 'r1' }],
  ['ReadSettings', { type: 'readSettings' }],
  [
    'SaveSettings',
    {
      type: 'saveSettings',
      settings: { version: 2, view: 'bilingual', activeModel: null, defaultStyle: '預設風格' },
    },
  ],
  ['SaveKey', { type: 'saveKey', keyId: 'opencode', key: 'sk-test' }],
  ['DeleteKey', { type: 'deleteKey', keyId: 'gemini' }],
  ['DeleteKeyVercel', { type: 'deleteKey', keyId: 'vercel' }],
  ['ReadKeyHint', { type: 'readKeyHint', keyId: 'opencode' }],
  ['ReadKeyHintVercel', { type: 'readKeyHint', keyId: 'vercel' }],
  ['ReadCatalog', { type: 'readCatalog', site: 'kakuyomu', workId: '101' }],
  ['SalvageCatalog', { type: 'salvageCatalog', site: 'narou', workId: 'n1234ab' }],
  ['ReadCatalogRaw', { type: 'readCatalogRaw', site: 'kakuyomu', workId: '101' }],
  ['ListCatalogs', { type: 'listCatalogs' }],
  ['SaveCatalog', { type: 'saveCatalog', catalog }],
  ['DeleteCatalog', { type: 'deleteCatalog', site: 'kakuyomu', workId: '101' }],
  ['ClearTranslations', { type: 'clearTranslations' }],
  ['ClearTranslationsCutoff', { type: 'clearTranslations', cutoffMs: 1000 }],
  ['ReadStorageUsage', { type: 'readStorageUsage' }],
  ['ListProviders', { type: 'listProviders' }],
  ['ListModels', { type: 'listModels', provider: 'opencode-zen' }],
  ['ListModelsRefresh', { type: 'listModels', provider: 'opencode-go', refresh: true }],
  ['SetBadge', { type: 'setBadge', state: 'stale' }],
];

// TR-06: every request shape parses.
test.each(requests)('TestWorkerRequestSchema_%s_Parsed_Accepted', (_case, request) => {
  expect(WorkerRequestSchema.safeParse(request).success).toBe(true);
});

const invalidRequests: Array<[string, unknown]> = [
  ['UnknownType', { type: 'unknown' }],
  ['MissingWorkID', { type: 'readCatalog', site: 'kakuyomu' }],
  ['ReadCatalogSeparatorInWorkID', { type: 'readCatalog', site: 'kakuyomu', workId: 'w:1' }],
  ['SalvageCatalogSeparatorInWorkID', { type: 'salvageCatalog', site: 'narou', workId: 'w:1' }],
  ['ReadCatalogRawSeparatorInWorkID', { type: 'readCatalogRaw', site: 'kakuyomu', workId: 'w:1' }],
  ['DeleteCatalogSeparatorInWorkID', { type: 'deleteCatalog', site: 'kakuyomu', workId: 'w:1' }],
  ['UnknownSite', { type: 'readCatalog', site: 'unknown', workId: '101' }],
  ['UnknownProvider', { type: 'listModels', provider: 'unknown' }],
  ['BadRefreshFlag', { type: 'listModels', provider: 'opencode-go', refresh: 'yes' }],
  ['ShortKey', { type: 'saveKey', keyId: 'opencode', key: 'abc' }],
  ['ProviderForKey', { type: 'saveKey', keyId: 'opencode-zen', key: 'sk-test' }],
  [
    'EmptyMessages',
    {
      type: 'translateBatch',
      requestId: 'r1',
      model: { provider: 'opencode-go', model: 'm1' },
      messages: [],
    },
  ],
  ['ReplyAsRequest', { type: 'ack' }],
];

// TR-06: a message outside the request union is rejected.
test.each(invalidRequests)('TestWorkerRequestSchema_%s_Parsed_Rejected', (_case, request) => {
  expect(WorkerRequestSchema.safeParse(request).success).toBe(false);
});

const replies: Array<[string, unknown]> = [
  ['Batch', { type: 'batch', requestId: 'r1', translations: [] }],
  [
    'BatchFailure',
    {
      type: 'failure',
      requestId: 'r1',
      failure: {
        concept: 'translation',
        cause: { source: 'provider', code: 'provider' },
      },
    },
  ],
  [
    'SettingsFailure',
    {
      type: 'failure',
      failure: {
        concept: 'settings',
        cause: { source: 'storage', code: 'quota', recordKey: 'settings', detail: null },
      },
    },
  ],
  ['Cancelled', { type: 'cancelled', requestId: 'r1' }],
  ['Settings', { type: 'settings', settings: null }],
  ['KeyHint', { type: 'keyHint', hint: { version: 1, present: false, last4: '' } }],
  ['Catalog', { type: 'catalog', catalog: null }],
  ['SalvagedCatalog', { type: 'salvagedCatalog', repair: null }],
  [
    'SalvagedCatalogRepair',
    {
      type: 'salvagedCatalog',
      repair: {
        catalog: {
          ...catalog,
          name: '',
          terms: [['魔導', '魔法']],
          notes: '備註',
        },
        issues: ['name: too_small'],
      },
    },
  ],
  ['RawCatalog', { type: 'rawCatalog', text: '{"version":2}' }],
  ['RawCatalogAbsent', { type: 'rawCatalog', text: null }],
  ['Catalogs', { type: 'catalogs', catalogs: [catalog] }],
  ['StorageUsage', { type: 'storageUsage', usedBytes: 0, allowedBytes: 10485760 }],
  ['Providers', { type: 'providers', providers: ['opencode-zen'] }],
  ['Models', { type: 'models', models: ['m1'] }],
  [
    'ModelsFailure',
    {
      type: 'failure',
      failure: {
        concept: 'model-list',
        subject: { provider: 'opencode-zen' },
        cause: { source: 'provider', code: 'invalid-key' },
      },
    },
  ],
  ['Ack', { type: 'ack' }],
];

// TR-102, TR-53, TR-54, TR-87: every reply shape parses.
test.each(replies)('TestWorkerReplySchema_%s_Parsed_Accepted', (_case, reply) => {
  expect(WorkerReplySchema.safeParse(reply).success).toBe(true);
});

const sessionRequests: Array<[string, unknown]> = [
  ['Start', { type: 'startRun' }],
  ['Stop', { type: 'stopRun' }],
  ['Refresh', { type: 'refreshRun' }],
  ['SetView', { type: 'setView', view: 'original' }],
  [
    'SetSelectionProvider',
    { type: 'setSelection', selectedProvider: 'opencode-go', activeModel: null },
  ],
  [
    'SetSelectionModel',
    {
      type: 'setSelection',
      selectedProvider: 'opencode-go',
      activeModel: { provider: 'opencode-go', model: 'm1' },
    },
  ],
  ['SetSelectionClear', { type: 'setSelection', selectedProvider: null, activeModel: null }],
  ['ExportEpisode', { type: 'exportEpisode', format: 'html' }],
  ['ReadSessionState', { type: 'readSessionState' }],
];

// TR-102, TR-21: every session request shape parses.
test.each(sessionRequests)('TestSessionRequestSchema_%s_Parsed_Accepted', (_case, request) => {
  expect(SessionRequestSchema.safeParse(request).success).toBe(true);
});

// TR-102, TR-21: a selection must be one of the allowed nullable provider/model states.
const invalidSelections: Array<[string, unknown]> = [
  [
    'ActiveWithoutProvider',
    {
      type: 'setSelection',
      selectedProvider: null,
      activeModel: { provider: 'opencode-go', model: 'm1' },
    },
  ],
  [
    'ProviderMismatch',
    {
      type: 'setSelection',
      selectedProvider: 'opencode-go',
      activeModel: { provider: 'gemini', model: 'm1' },
    },
  ],
];

test.each(invalidSelections)('TestSessionRequestSchema_%s_Parsed_Rejected', (_case, request) => {
  expect(SessionRequestSchema.safeParse(request).success).toBe(false);
});

// TR-06: a worker request is not a session request.
test('TestSessionRequestSchema_WorkerRequest_Parsed_Rejected', () => {
  expect(SessionRequestSchema.safeParse({ type: 'readSettings' }).success).toBe(false);
});

const absentHints = {
  opencode: { version: 1, present: false, last4: '' },
  gemini: { version: 1, present: false, last4: '' },
  vercel: { version: 1, present: false, last4: '' },
};

const sessionState = {
  site: 'kakuyomu',
  workId: '101',
  workTitle: '作品名',
  phase: 'idle',
  done: 0,
  total: 0,
  refusedItemIds: [],
  hasStoredTranslation: false,
  storedTranslationIsStale: false,
  view: 'bilingual',
  selectedProvider: null,
  activeModel: null,
  keyHints: absentHints,
  catalogName: null,
  runFailure: null,
  contextFailure: null,
};

// TR-102: the session state reply parses.
test('TestSessionReplySchema_SessionState_Parsed_Accepted', () => {
  expect(SessionReplySchema.safeParse({ type: 'sessionState', state: sessionState }).success).toBe(
    true,
  );
});

// TR-102: the non-episode page reply parses.
test('TestSessionReplySchema_PageUnsupported_Parsed_Accepted', () => {
  expect(SessionReplySchema.safeParse({ type: 'pageUnsupported' }).success).toBe(true);
});

// TR-102, TR-21: the session state accepts every allowed nullable selection state.
test('TestSessionReplySchema_SessionStateSelection_Parsed_Allowed', () => {
  const providerOnly = {
    ...sessionState,
    selectedProvider: 'opencode-go',
    activeModel: null,
  };
  const model = {
    ...sessionState,
    selectedProvider: 'opencode-go',
    activeModel: { provider: 'opencode-go', model: 'm1' },
  };
  expect(SessionReplySchema.safeParse({ type: 'sessionState', state: providerOnly }).success).toBe(
    true,
  );
  expect(SessionReplySchema.safeParse({ type: 'sessionState', state: model }).success).toBe(true);
});

// TR-102, TR-21: an active model without a matching selected provider is rejected.
test('TestSessionReplySchema_SessionStateActiveWithoutProvider_Parsed_Rejected', () => {
  const state = {
    ...sessionState,
    selectedProvider: null,
    activeModel: { provider: 'opencode-go', model: 'm1' },
  };
  expect(SessionReplySchema.safeParse({ type: 'sessionState', state }).success).toBe(false);
});

// TR-102: the session state names a known site only.
test('TestSessionReplySchema_UnknownSite_Parsed_Rejected', () => {
  const state = { ...sessionState, site: 'unknown' };
  expect(SessionReplySchema.safeParse({ type: 'sessionState', state }).success).toBe(false);
});

// TR-102, TR-22: the session state work ID is a canonical identifier without the separator.
test('TestSessionReplySchema_SessionStateWorkIDSeparator_Parsed_Rejected', () => {
  const state = { ...sessionState, workId: 'w:1' };
  expect(SessionReplySchema.safeParse({ type: 'sessionState', state }).success).toBe(false);
});

// TR-102, TR-129: the session state work title is text.
test('TestSessionReplySchema_SessionStateWorkTitleNonString_Parsed_Rejected', () => {
  const state = { ...sessionState, workTitle: 1 };
  expect(SessionReplySchema.safeParse({ type: 'sessionState', state }).success).toBe(false);
});

// TR-102, TR-31: the session state rejects an unknown run phase.
test('TestSessionReplySchema_UnknownPhase_Parsed_Rejected', () => {
  const state = { ...sessionState, phase: 'paused' };
  expect(SessionReplySchema.safeParse({ type: 'sessionState', state }).success).toBe(false);
});

// TR-102: an unknown export format is rejected.
test('TestSessionRequestSchema_UnknownExportFormat_Parsed_Rejected', () => {
  expect(SessionRequestSchema.safeParse({ type: 'exportEpisode', format: 'pdf' }).success).toBe(
    false,
  );
});

// TR-102: the export reply carries the file or null.
test('TestSessionReplySchema_Export_Parsed_Accepted', () => {
  const file = { type: 'export', file: { name: 'episode-kakuyomu-101-202.html', text: '<p></p>' } };
  expect(SessionReplySchema.safeParse(file).success).toBe(true);
  expect(SessionReplySchema.safeParse({ type: 'export', file: null }).success).toBe(true);
});

// TR-102, TR-54, TR-87: the session state reply carries a concept failure.
test('TestSessionReplySchema_SessionStateFailure_Parsed_Accepted', () => {
  const state = {
    ...sessionState,
    runFailure: {
      concept: 'translation',
      cause: { source: 'provider', code: 'rate-limit', retryAfterMs: 1000 },
    },
  };
  expect(SessionReplySchema.safeParse({ type: 'sessionState', state }).success).toBe(true);
});

// TR-102, TR-87: a failure with a provider ID as its key subject is rejected.
test('TestWorkerReplySchema_KeyFailureProviderSubject_Parsed_Rejected', () => {
  expect(
    WorkerReplySchema.safeParse({
      type: 'failure',
      failure: {
        concept: 'key',
        subject: { keyId: 'opencode-go' },
        cause: { source: 'storage', code: 'unavailable', recordKey: 'key:opencode', detail: null },
      },
    }).success,
  ).toBe(false);
});

// TR-102, TR-54, TR-87: a malformed failure is rejected.
test('TestSessionReplySchema_MalformedFailure_Parsed_Rejected', () => {
  const state = { ...sessionState, runFailure: { concept: 'translation', cause: { code: 'x' } } };
  expect(SessionReplySchema.safeParse({ type: 'sessionState', state }).success).toBe(false);
});

// TR-64, TR-137: a model-list failure cause cannot carry the refusal code.
test('TestWorkerReplySchema_ModelListRefused_Parsed_Rejected', () => {
  expect(
    WorkerReplySchema.safeParse({
      type: 'failure',
      failure: {
        concept: 'model-list',
        subject: { provider: 'opencode-go' },
        cause: { source: 'provider', code: 'refused' },
      },
    }).success,
  ).toBe(false);
});

// TR-35, TR-53: a failure payload strips a message and keeps only the documented fields.
test('TestSessionReplySchema_FailureMessage_Parsed_Stripped', () => {
  const state = {
    ...sessionState,
    runFailure: {
      concept: 'translation',
      message: 'not sent',
      cause: { source: 'provider', code: 'provider', message: 'not sent' },
    },
  };
  const parsed = SessionReplySchema.parse({ type: 'sessionState', state });
  if (parsed.type !== 'sessionState') {
    throw new Error('expected a session state reply');
  }
  expect(parsed.state.runFailure).toEqual({
    concept: 'translation',
    cause: { source: 'provider', code: 'provider' },
  });
});
