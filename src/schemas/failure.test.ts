import { expect, test } from 'vitest';
import { FailureSchema, StorageFailureSchema } from './failure';

const storage = {
  source: 'storage',
  code: 'corrupt',
  recordKey: 'key:opencode',
  detail: 'value: invalid_type',
};

const validCases: Array<[string, unknown]> = [
  [
    'KeyProvider',
    {
      concept: 'key',
      subject: { keyId: 'opencode' },
      cause: { source: 'provider', code: 'invalid-key' },
    },
  ],
  [
    'KeyStorage',
    {
      concept: 'key',
      subject: { keyId: 'gemini' },
      cause: storage,
    },
  ],
  [
    'ModelListProvider',
    {
      concept: 'model-list',
      subject: { provider: 'gemini' },
      cause: { source: 'provider', code: 'rate-limit', retryAfterMs: 1000 },
    },
  ],
  [
    'ModelListStorage',
    {
      concept: 'model-list',
      subject: { provider: 'opencode-go' },
      cause: { ...storage, code: 'unavailable', detail: null },
    },
  ],
  [
    'TranslationProvider',
    {
      concept: 'translation',
      cause: { source: 'provider', code: 'refused' },
    },
  ],
  [
    'TranslationStorage',
    {
      concept: 'translation',
      cause: { ...storage, recordKey: 'translation:kakuyomu:101:202' },
    },
  ],
  [
    'CatalogStorage',
    { concept: 'catalog', subject: { site: 'kakuyomu', workId: '101' }, cause: storage },
  ],
  ['CatalogStorageNoSubject', { concept: 'catalog', cause: storage }],
  ['SettingsStorage', { concept: 'settings', cause: { ...storage, recordKey: 'settings' } }],
  [
    'EpisodeRecordStorage',
    {
      concept: 'episode-record',
      cause: { ...storage, recordKey: 'checkpoint:kakuyomu:101:202' },
    },
  ],
  [
    'StorageUsage',
    { concept: 'storage', cause: { ...storage, recordKey: 'storage', detail: null } },
  ],
];

// TR-53, TR-87: every concept failure with a valid cause parses.
test.each(validCases)('TestFailureSchema_%s_Parsed_Accepted', (_case, value) => {
  expect(FailureSchema.safeParse(value).success).toBe(true);
});

const invalidCases: Array<[string, unknown]> = [
  ['UnknownConcept', { concept: 'other', cause: storage }],
  [
    'KeyProviderSubject',
    {
      concept: 'key',
      subject: { keyId: 'opencode-go' },
      cause: storage,
    },
  ],
  [
    'ModelListRefused',
    {
      concept: 'model-list',
      subject: { provider: 'opencode-go' },
      cause: { source: 'provider', code: 'refused' },
    },
  ],
  [
    'KeyRateLimit',
    {
      concept: 'key',
      subject: { keyId: 'opencode' },
      cause: { source: 'provider', code: 'rate-limit' },
    },
  ],
  ['KeyMissingSubject', { concept: 'key', cause: storage }],
  ['CatalogMissingWorkID', { concept: 'catalog', subject: { site: 'kakuyomu' }, cause: storage }],
  ['CatalogMissingSite', { concept: 'catalog', subject: { workId: '101' }, cause: storage }],
  [
    'CatalogSeparatorInWorkID',
    { concept: 'catalog', subject: { site: 'kakuyomu', workId: 'w:1' }, cause: storage },
  ],
  [
    'CatalogWrongSubjectField',
    { concept: 'catalog', subject: { site: 'kakuyomu', workId: 101 }, cause: storage },
  ],
  [
    'CatalogProviderCause',
    {
      concept: 'catalog',
      subject: { site: 'kakuyomu', workId: '101' },
      cause: { source: 'provider', code: 'provider' },
    },
  ],
  [
    'StorageMissingSource',
    {
      concept: 'settings',
      cause: { code: 'unavailable', recordKey: 'settings', detail: null },
    },
  ],
  [
    'StorageWrongSource',
    {
      concept: 'settings',
      cause: { ...storage, source: 'provider' },
    },
  ],
  ['SettingsMissingCause', { concept: 'settings' }],
];

// TR-03, TR-22, TR-53, TR-54, TR-87, TR-137: invalid concepts, causes, codes and subjects are rejected.
test.each(invalidCases)('TestFailureSchema_%s_Parsed_Rejected', (_case, value) => {
  expect(FailureSchema.safeParse(value).success).toBe(false);
});

// TR-44, TR-53: a storage failure requires its storage source and sanitized fields.
test('TestStorageFailureSchema_MissingSource_Parsed_Rejected', () => {
  expect(
    StorageFailureSchema.safeParse({
      code: 'unavailable',
      recordKey: 'settings',
      detail: null,
    }).success,
  ).toBe(false);
  expect(StorageFailureSchema.safeParse(storage).success).toBe(true);
});

// TR-35, TR-53: a failure payload carries only documented fields, never a message or extra field.
test('TestFailureSchema_MessageAndExtraFields_Parsed_CarriesContractFieldsOnly', () => {
  const parsed = FailureSchema.parse({
    concept: 'settings',
    message: 'not sent',
    cause: { ...storage, message: 'not sent' },
  });
  expect(parsed).toEqual({ concept: 'settings', cause: storage });
});
