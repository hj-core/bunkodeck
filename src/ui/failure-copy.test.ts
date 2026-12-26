import { expect, test } from 'vitest';
import type { Failure, StorageFailure } from '@/domain/failure';
import { copy } from './copy';
import {
  type FailureCopyContext,
  failureCopy,
  reportAction,
  unexpectedFailureCopy,
} from './failure-copy';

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

const translationFailureCopyCtx: FailureCopyContext = { translationSection: true };
const popupModelFailureCopyCtx: FailureCopyContext = {
  translationSection: false,
  fallbackResource: copy.modelList,
};
const optionsKeyFailureCopyCtx: FailureCopyContext = {
  translationSection: false,
  fallbackResource: copy.apiKey,
};
const optionsModelFailureCopyCtx: FailureCopyContext = {
  translationSection: false,
  fallbackResource: copy.modelList,
};
const optionsPageFailureCopyCtx: FailureCopyContext = {
  translationSection: false,
  fallbackResource: copy.settings,
};
const optionsCatalogFailureCopyCtx: FailureCopyContext = {
  translationSection: false,
  fallbackResource: copy.catalog,
};
const storageFailureCopyCtx: FailureCopyContext = {
  translationSection: false,
  fallbackResource: copy.storage,
};

const cases: Array<[string, Failure, FailureCopyContext, string]> = [
  // key: provider and storage causes with the key resource label and explicit fallback
  [
    'KeyProviderInvalid',
    {
      concept: 'key',
      subject: { keyId: 'opencode' },
      cause: { source: 'provider', code: 'invalid-key' },
    },
    optionsKeyFailureCopyCtx,
    'API 金鑰無效。',
  ],
  [
    'KeyStorageCorrupt',
    {
      concept: 'key',
      subject: { keyId: 'opencode' },
      cause: storageCause('corrupt', 'key:opencode', 'value: invalid_type'),
    },
    optionsKeyFailureCopyCtx,
    'key:opencode 無法讀取（value: invalid_type），已略過。',
  ],
  [
    'KeyStorageCorruptNoDetail',
    {
      concept: 'key',
      subject: { keyId: 'opencode' },
      cause: storageCause('corrupt', 'key:opencode'),
    },
    optionsKeyFailureCopyCtx,
    '無法存取 API 金鑰，請稍後再試。',
  ],
  [
    'KeyStorageQuota',
    {
      concept: 'key',
      subject: { keyId: 'gemini' },
      cause: storageCause('quota', 'key:gemini'),
    },
    optionsKeyFailureCopyCtx,
    '儲存空間已滿，無法儲存 key:gemini。',
  ],
  [
    'KeyStorageUnavailable',
    {
      concept: 'key',
      subject: { keyId: 'gemini' },
      cause: unavailable,
    },
    optionsKeyFailureCopyCtx,
    '無法存取 API 金鑰，請稍後再試。',
  ],

  // model-list: provider and storage causes in popup and options model contexts
  [
    'ModelListProviderInvalidPopup',
    {
      concept: 'model-list',
      subject: { provider: 'opencode-go' },
      cause: { source: 'provider', code: 'invalid-key' },
    },
    popupModelFailureCopyCtx,
    'API 金鑰無效。',
  ],
  [
    'ModelListProviderRateLimitPopup',
    {
      concept: 'model-list',
      subject: { provider: 'gemini' },
      cause: { source: 'provider', code: 'rate-limit', retryAfterMs: 1000 },
    },
    popupModelFailureCopyCtx,
    '已達請求上限，請稍後再試。',
  ],
  [
    'ModelListProviderTimeoutPopup',
    {
      concept: 'model-list',
      subject: { provider: 'gemini' },
      cause: { source: 'provider', code: 'timeout' },
    },
    popupModelFailureCopyCtx,
    '無法存取模型清單，請稍後再試。',
  ],
  [
    'ModelListProviderBadRequestOptions',
    {
      concept: 'model-list',
      subject: { provider: 'opencode-zen' },
      cause: { source: 'provider', code: 'bad-request' },
    },
    optionsModelFailureCopyCtx,
    '無法存取模型清單，請稍後再試。',
  ],
  [
    'ModelListProviderProviderOptions',
    {
      concept: 'model-list',
      subject: { provider: 'opencode-zen' },
      cause: { source: 'provider', code: 'provider' },
    },
    optionsModelFailureCopyCtx,
    '無法存取模型清單，請稍後再試。',
  ],
  [
    'ModelListStorageCorruptPopup',
    {
      concept: 'model-list',
      subject: { provider: 'opencode-go' },
      cause: corruptDetail,
    },
    popupModelFailureCopyCtx,
    'catalog:101 無法讀取（name: too_small），已略過。',
  ],
  [
    'ModelListStorageQuotaOptions',
    {
      concept: 'model-list',
      subject: { provider: 'gemini' },
      cause: quota,
    },
    optionsModelFailureCopyCtx,
    '儲存空間已滿，無法儲存 settings。',
  ],
  [
    'ModelListStorageUnavailablePopup',
    {
      concept: 'model-list',
      subject: { provider: 'gemini' },
      cause: unavailable,
    },
    popupModelFailureCopyCtx,
    '無法存取模型清單，請稍後再試。',
  ],
  [
    'ModelListStorageUnavailableOptions',
    {
      concept: 'model-list',
      subject: { provider: 'gemini' },
      cause: unavailable,
    },
    optionsModelFailureCopyCtx,
    '無法存取模型清單，請稍後再試。',
  ],
  [
    'ModelListStorageCorruptNoDetailKeyRow',
    {
      concept: 'model-list',
      subject: { provider: 'opencode-zen' },
      cause: corruptNoDetail,
    },
    optionsModelFailureCopyCtx,
    '無法存取模型清單，請稍後再試。',
  ],

  // translation: provider causes on the hint, storage causes on the storage line
  [
    'TranslationProviderInvalid',
    {
      concept: 'translation',
      cause: { source: 'provider', code: 'invalid-key' },
    },
    translationFailureCopyCtx,
    'API 金鑰無效。',
  ],
  [
    'TranslationProviderRateLimit',
    {
      concept: 'translation',
      cause: { source: 'provider', code: 'rate-limit' },
    },
    translationFailureCopyCtx,
    '已達請求上限，請稍後再試。',
  ],
  [
    'TranslationProviderRefused',
    {
      concept: 'translation',
      cause: { source: 'provider', code: 'refused' },
    },
    translationFailureCopyCtx,
    '翻譯失敗，請稍後再試。',
  ],
  [
    'TranslationProviderTimeout',
    {
      concept: 'translation',
      cause: { source: 'provider', code: 'timeout' },
    },
    translationFailureCopyCtx,
    '翻譯失敗，請稍後再試。',
  ],
  [
    'TranslationStorageCorrupt',
    {
      concept: 'translation',
      cause: corruptDetail,
    },
    translationFailureCopyCtx,
    'catalog:101 無法讀取（name: too_small），已略過。',
  ],
  [
    'TranslationStorageCorruptNoDetail',
    {
      concept: 'translation',
      cause: corruptNoDetail,
    },
    translationFailureCopyCtx,
    '翻譯失敗，請稍後再試。',
  ],
  [
    'TranslationStorageQuota',
    {
      concept: 'translation',
      cause: quota,
    },
    translationFailureCopyCtx,
    '儲存空間已滿，無法儲存 settings。',
  ],
  [
    'TranslationStorageUnknown',
    {
      concept: 'translation',
      cause: storageCause('unknown', 'storage'),
    },
    translationFailureCopyCtx,
    '翻譯失敗，請稍後再試。',
  ],

  // catalog, settings, episode-record and storage causes by context
  [
    'CatalogStorageCorrupt',
    {
      concept: 'catalog',
      subject: { site: 'kakuyomu', workId: '101' },
      cause: corruptDetail,
    },
    optionsCatalogFailureCopyCtx,
    'catalog:101 無法讀取（name: too_small），已略過。',
  ],
  [
    'CatalogStorageQuota',
    {
      concept: 'catalog',
      subject: { site: 'kakuyomu', workId: '101' },
      cause: quota,
    },
    optionsCatalogFailureCopyCtx,
    '儲存空間已滿，無法儲存 settings。',
  ],
  [
    'CatalogStorageUnavailable',
    {
      concept: 'catalog',
      subject: { site: 'narou', workId: 'n1234ab' },
      cause: unavailable,
    },
    optionsCatalogFailureCopyCtx,
    '無法存取譯文規則，請稍後再試。',
  ],
  [
    'SettingsStorageCorrupt',
    {
      concept: 'settings',
      cause: storageCause('corrupt', 'settings', 'version: invalid_value'),
    },
    optionsPageFailureCopyCtx,
    'settings 無法讀取（version: invalid_value），已略過。',
  ],
  [
    'SettingsStorageQuota',
    {
      concept: 'settings',
      cause: quota,
    },
    optionsPageFailureCopyCtx,
    '儲存空間已滿，無法儲存 settings。',
  ],
  [
    'SettingsStorageUnavailableOptionsPage',
    {
      concept: 'settings',
      cause: unavailable,
    },
    optionsPageFailureCopyCtx,
    '無法存取設定，請稍後再試。',
  ],
  [
    'SettingsStorageUnavailableTranslation',
    {
      concept: 'settings',
      cause: unavailable,
    },
    translationFailureCopyCtx,
    '翻譯失敗，請稍後再試。',
  ],
  [
    'EpisodeRecordStorageCorruptTranslation',
    {
      concept: 'episode-record',
      cause: storageCause('corrupt', 'translation:kakuyomu:101:202', 'version: invalid_value'),
    },
    translationFailureCopyCtx,
    'translation:kakuyomu:101:202 無法讀取（version: invalid_value），已略過。',
  ],
  [
    'EpisodeRecordStorageQuotaTranslation',
    {
      concept: 'episode-record',
      cause: storageCause('quota', 'translation:kakuyomu:101:202'),
    },
    translationFailureCopyCtx,
    '儲存空間已滿，無法儲存 translation:kakuyomu:101:202。',
  ],
  [
    'EpisodeRecordStorageUnavailableTranslation',
    {
      concept: 'episode-record',
      cause: unavailable,
    },
    translationFailureCopyCtx,
    '翻譯失敗，請稍後再試。',
  ],
  [
    'StorageStorageCorrupt',
    {
      concept: 'storage',
      cause: corruptDetail,
    },
    storageFailureCopyCtx,
    'catalog:101 無法讀取（name: too_small），已略過。',
  ],
  [
    'StorageStorageQuota',
    {
      concept: 'storage',
      cause: quota,
    },
    storageFailureCopyCtx,
    '儲存空間已滿，無法儲存 settings。',
  ],
  [
    'StorageStorageUnavailable',
    {
      concept: 'storage',
      cause: unavailable,
    },
    storageFailureCopyCtx,
    '無法存取儲存空間，請稍後再試。',
  ],
  [
    'StorageStorageUnavailableCatalogContext',
    {
      concept: 'storage',
      cause: unavailable,
    },
    optionsCatalogFailureCopyCtx,
    '無法存取譯文規則，請稍後再試。',
  ],
  [
    'ActionProviderProviderTranslation',
    {
      concept: 'translation',
      cause: { source: 'provider', code: 'provider' },
    },
    translationFailureCopyCtx,
    '翻譯失敗，請稍後再試。',
  ],
  [
    'ActionStorageCorruptTranslation',
    {
      concept: 'episode-record',
      cause: corruptDetail,
    },
    translationFailureCopyCtx,
    'catalog:101 無法讀取（name: too_small），已略過。',
  ],
  [
    'ExportProviderRateLimitTranslation',
    {
      concept: 'translation',
      cause: { source: 'provider', code: 'rate-limit' },
    },
    translationFailureCopyCtx,
    '已達請求上限，請稍後再試。',
  ],
  [
    'OptionsPageProviderInvalid',
    {
      concept: 'key',
      subject: { keyId: 'opencode' },
      cause: { source: 'provider', code: 'invalid-key' },
    },
    optionsPageFailureCopyCtx,
    'API 金鑰無效。',
  ],
  [
    'OptionsCatalogProviderRateLimitTranslation',
    {
      concept: 'translation',
      cause: { source: 'provider', code: 'rate-limit' },
    },
    optionsCatalogFailureCopyCtx,
    '已達請求上限，請稍後再試。',
  ],
  [
    'StorageProviderInvalid',
    {
      concept: 'key',
      subject: { keyId: 'gemini' },
      cause: { source: 'provider', code: 'invalid-key' },
    },
    storageFailureCopyCtx,
    'API 金鑰無效。',
  ],
];

// TR-44, TR-55, TR-90, TR-91, FR-ERR-01, FR-STOR-01, UI-14;
// C-08, C-09, C-12, C-13, C-14, C-34, C-43, C-44, C-50, C-77, C-78:
// every concept, cause and semantic context yields its exact copy.
test.each(cases)('TestFailureCopy_%s_Read_Message', (_case, failure, context, expectedMessage) => {
  expect(failureCopy(failure, context)).toBe(expectedMessage);
});

const unexpectedCases: Array<[string, FailureCopyContext, string]> = [
  ['PopupModel', popupModelFailureCopyCtx, '無法存取模型清單，請稍後再試。'],
  ['PopupTranslation', translationFailureCopyCtx, '翻譯失敗，請稍後再試。'],
  ['OptionsKey', optionsKeyFailureCopyCtx, '無法存取 API 金鑰，請稍後再試。'],
  ['OptionsModel', optionsModelFailureCopyCtx, '無法存取模型清單，請稍後再試。'],
  ['OptionsPage', optionsPageFailureCopyCtx, '無法存取設定，請稍後再試。'],
  ['OptionsCatalog', optionsCatalogFailureCopyCtx, '無法存取譯文規則，請稍後再試。'],
  ['Storage', storageFailureCopyCtx, '無法存取儲存空間，請稍後再試。'],
];

// TR-90, UI-14; C-08, C-09, C-12, C-34, C-50, C-77, C-78:
// an unexpected non-domain exception uses C-77 with the context resource, or C-12 in translation.
test.each(unexpectedCases)(
  'TestUnexpectedFailureCopy_%s_Read_Fallback',
  (_case, context, expectedMessage) => {
    expect(unexpectedFailureCopy(context)).toBe(expectedMessage);
  },
);

const actionCases: Array<[string, () => Promise<void>, FailureCopyContext, string[]]> = [
  ['Resolves', () => Promise.resolve(), optionsPageFailureCopyCtx, []],
  [
    'RejectsOptionsPage',
    () => Promise.reject(new Error('boom')),
    optionsPageFailureCopyCtx,
    ['無法存取設定，請稍後再試。'],
  ],
  [
    'RejectsTranslation',
    () => Promise.reject(new Error('boom')),
    translationFailureCopyCtx,
    ['翻譯失敗，請稍後再試。'],
  ],
];

// TR-90, UI-14; C-08, C-12, C-77: an action reports its unexpected failure and settles; a success reports nothing.
test.each(actionCases)(
  'TestReportAction_%s_Reported_Settled',
  async (_case, action, context, expectedMessages) => {
    const messages: string[] = [];
    await expect(
      reportAction(action, context, (message) => messages.push(message)),
    ).resolves.toBeUndefined();
    expect(messages).toEqual(expectedMessages);
  },
);
