import { expect, test } from 'vitest';
import type { Failure, StorageFailure } from '@/domain/failure';
import { failureCopy, reportAction, unexpectedFailureCopy } from './failure-copy';

/** A storage cause with its code, record and sanitized detail. */
function storageCause(
  code: StorageFailure['code'],
  recordKey = 'settings',
  detail: string | null = null,
): StorageFailure {
  return { source: 'storage', code, recordKey, detail };
}

const corruptDetail = storageCause('corrupt', 'catalog:101', 'name: too_small');
const corruptNoDetail = storageCause('corrupt', 'catalog:101');
const quota = storageCause('quota', 'settings');
const unavailable = storageCause('unavailable', 'storage');

const cases: Array<[string, Failure, string]> = [
  // Causes take precedence over the concept copy: C-13/C-14 and C-43/C-44.
  [
    'KeyProviderInvalid',
    {
      concept: 'key',
      subject: { keyId: 'opencode' },
      cause: { source: 'provider', code: 'invalid-key' },
    },
    'API 金鑰無效。',
  ],
  [
    'KeyStorageCorrupt',
    {
      concept: 'key',
      subject: { keyId: 'opencode' },
      cause: storageCause('corrupt', 'key:opencode', 'value: invalid_type'),
    },
    'key:opencode 無法讀取（value: invalid_type），已略過。',
  ],
  [
    'KeyStorageQuota',
    {
      concept: 'key',
      subject: { keyId: 'gemini' },
      cause: storageCause('quota', 'key:gemini'),
    },
    '儲存空間已滿，無法儲存 key:gemini。',
  ],
  [
    'KeyStorageUnavailable',
    {
      concept: 'key',
      subject: { keyId: 'gemini' },
      cause: unavailable,
    },
    '無法存取 API 金鑰，請稍後再試。',
  ],
  [
    'KeyStorageCorruptNoDetail',
    {
      concept: 'key',
      subject: { keyId: 'opencode' },
      cause: storageCause('corrupt', 'key:opencode'),
    },
    '無法存取 API 金鑰，請稍後再試。',
  ],
  [
    'ModelListProviderRateLimit',
    {
      concept: 'model-list',
      subject: { provider: 'gemini' },
      cause: { source: 'provider', code: 'rate-limit', retryAfterMs: 1000 },
    },
    '已達請求上限，請稍後再試。',
  ],
  [
    'ModelListProviderTimeout',
    {
      concept: 'model-list',
      subject: { provider: 'gemini' },
      cause: { source: 'provider', code: 'timeout' },
    },
    '無法存取模型清單，請稍後再試。',
  ],
  [
    'ModelListVercelInvalidKey',
    {
      concept: 'model-list',
      subject: { provider: 'vercel' },
      cause: { source: 'provider', code: 'invalid-key' },
    },
    'API 金鑰無效。',
  ],
  [
    'ModelListVercelProvider',
    {
      concept: 'model-list',
      subject: { provider: 'vercel' },
      cause: { source: 'provider', code: 'provider' },
    },
    '無法存取模型清單，請稍後再試。',
  ],
  [
    'ModelListStorageCorrupt',
    {
      concept: 'model-list',
      subject: { provider: 'opencode-go' },
      cause: corruptDetail,
    },
    'catalog:101 無法讀取（name: too_small），已略過。',
  ],
  [
    'ModelListStorageQuota',
    {
      concept: 'model-list',
      subject: { provider: 'gemini' },
      cause: quota,
    },
    '儲存空間已滿，無法儲存 settings。',
  ],
  [
    'ModelListStorageUnavailable',
    {
      concept: 'model-list',
      subject: { provider: 'gemini' },
      cause: unavailable,
    },
    '無法存取模型清單，請稍後再試。',
  ],
  [
    'ModelListStorageCorruptNoDetail',
    {
      concept: 'model-list',
      subject: { provider: 'opencode-zen' },
      cause: corruptNoDetail,
    },
    '無法存取模型清單，請稍後再試。',
  ],
  [
    'TranslationProviderInvalid',
    {
      concept: 'translation',
      cause: { source: 'provider', code: 'invalid-key' },
    },
    'API 金鑰無效。',
  ],
  [
    'TranslationProviderRateLimit',
    {
      concept: 'translation',
      cause: { source: 'provider', code: 'rate-limit' },
    },
    '已達請求上限，請稍後再試。',
  ],
  [
    'TranslationProviderRefused',
    {
      concept: 'translation',
      cause: { source: 'provider', code: 'refused' },
    },
    '翻譯失敗，請稍後再試。',
  ],
  [
    'TranslationStorageCorrupt',
    {
      concept: 'translation',
      cause: corruptDetail,
    },
    'catalog:101 無法讀取（name: too_small），已略過。',
  ],
  [
    'TranslationStorageCorruptNoDetail',
    {
      concept: 'translation',
      cause: corruptNoDetail,
    },
    '翻譯失敗，請稍後再試。',
  ],
  [
    'TranslationStorageQuota',
    {
      concept: 'translation',
      cause: quota,
    },
    '儲存空間已滿，無法儲存 settings。',
  ],
  [
    'TranslationStorageUnavailable',
    {
      concept: 'translation',
      cause: unavailable,
    },
    '翻譯失敗，請稍後再試。',
  ],
  [
    'CatalogStorageCorrupt',
    {
      concept: 'catalog',
      subject: { site: 'kakuyomu', workId: '101' },
      cause: corruptDetail,
    },
    'catalog:101 無法讀取（name: too_small），已略過。',
  ],
  [
    'CatalogStorageQuota',
    {
      concept: 'catalog',
      subject: { site: 'kakuyomu', workId: '101' },
      cause: quota,
    },
    '儲存空間已滿，無法儲存 settings。',
  ],
  [
    'CatalogStorageUnavailable',
    {
      concept: 'catalog',
      subject: { site: 'narou', workId: 'n1234ab' },
      cause: unavailable,
    },
    '無法存取譯文規則，請稍後再試。',
  ],
  [
    'CatalogStorageUnavailableNoSubject',
    {
      concept: 'catalog',
      cause: unavailable,
    },
    '無法存取譯文規則，請稍後再試。',
  ],
  [
    'SettingsStorageCorrupt',
    {
      concept: 'settings',
      cause: storageCause('corrupt', 'settings', 'version: invalid_value'),
    },
    'settings 無法讀取（version: invalid_value），已略過。',
  ],
  [
    'SettingsStorageQuota',
    {
      concept: 'settings',
      cause: quota,
    },
    '儲存空間已滿，無法儲存 settings。',
  ],
  [
    'SettingsStorageUnavailable',
    {
      concept: 'settings',
      cause: unavailable,
    },
    '無法存取設定，請稍後再試。',
  ],
  [
    'EpisodeRecordStorageCorrupt',
    {
      concept: 'episode-record',
      cause: storageCause('corrupt', 'translation:kakuyomu:101:202', 'version: invalid_value'),
    },
    'translation:kakuyomu:101:202 無法讀取（version: invalid_value），已略過。',
  ],
  [
    'EpisodeRecordStorageQuota',
    {
      concept: 'episode-record',
      cause: storageCause('quota', 'translation:kakuyomu:101:202'),
    },
    '儲存空間已滿，無法儲存 translation:kakuyomu:101:202。',
  ],
  [
    'EpisodeRecordStorageUnavailable',
    {
      concept: 'episode-record',
      cause: unavailable,
    },
    '無法存取翻譯，請稍後再試。',
  ],
  [
    'StorageStorageCorrupt',
    {
      concept: 'storage',
      cause: corruptDetail,
    },
    'catalog:101 無法讀取（name: too_small），已略過。',
  ],
  [
    'StorageStorageQuota',
    {
      concept: 'storage',
      cause: quota,
    },
    '儲存空間已滿，無法儲存 settings。',
  ],
  [
    'StorageStorageUnavailable',
    {
      concept: 'storage',
      cause: unavailable,
    },
    '無法存取儲存空間，請稍後再試。',
  ],
];

// TR-44, TR-55, TR-64, TR-84, TR-90, TR-135, FR-ERR-01, FR-ERR-02, FR-STOR-01, FR-STOR-02, FR-STOR-04,
// FR-KEY-13, FR-SITE-01, UI-14; C-08, C-09, C-12–C-14, C-34, C-43, C-44, C-50, C-70, C-77, C-78:
// every concept and cause resolves by the concept-first map with cause precedence.
test.each(cases)('TestFailureCopy_%s_Read_Message', (_case, failure, expectedMessage) => {
  expect(failureCopy(failure)).toBe(expectedMessage);
});

const unexpectedCases: Array<[string, Parameters<typeof unexpectedFailureCopy>[0], string]> = [
  ['ModelList', 'model-list', '無法存取模型清單，請稍後再試。'],
  ['Translation', 'translation', '翻譯失敗，請稍後再試。'],
  ['Key', 'key', '無法存取 API 金鑰，請稍後再試。'],
  ['Catalog', 'catalog', '無法存取譯文規則，請稍後再試。'],
  ['Settings', 'settings', '無法存取設定，請稍後再試。'],
  ['EpisodeRecord', 'episode-record', '無法存取翻譯，請稍後再試。'],
  ['Storage', 'storage', '無法存取儲存空間，請稍後再試。'],
];

// TR-90, UI-14; C-08, C-09, C-12, C-34, C-50, C-70, C-77, C-78:
// an unexpected non-domain exception selects the same concept map by its scope.
test.each(unexpectedCases)(
  'TestUnexpectedFailureCopy_%s_Read_ConceptCopy',
  (_case, scope, expectedMessage) => {
    expect(unexpectedFailureCopy(scope)).toBe(expectedMessage);
  },
);

const actionCases: Array<
  [string, () => Promise<void>, Parameters<typeof reportAction>[1], string[]]
> = [
  ['Resolves', () => Promise.resolve(), 'settings', []],
  [
    'RejectsSettings',
    () => Promise.reject(new Error('boom')),
    'settings',
    ['無法存取設定，請稍後再試。'],
  ],
  [
    'RejectsTranslation',
    () => Promise.reject(new Error('boom')),
    'translation',
    ['翻譯失敗，請稍後再試。'],
  ],
  [
    'RejectsCatalog',
    () => Promise.reject(new Error('boom')),
    'catalog',
    ['無法存取譯文規則，請稍後再試。'],
  ],
];

// TR-90, UI-14; C-08, C-12, C-34, C-77: an action reports its unexpected failure and settles; a success reports nothing.
test.each(actionCases)(
  'TestReportAction_%s_Reported_Settled',
  async (_case, action, scope, expectedMessages) => {
    const messages: string[] = [];
    await expect(
      reportAction(action, scope, (message) => messages.push(message)),
    ).resolves.toBeUndefined();
    expect(messages).toEqual(expectedMessages);
  },
);
