import { expect, test } from 'vitest';
import type { Failure, StorageFailure } from '@/domain/failure';
import {
  type FailurePlacement,
  type FailureSurface,
  presentFailure,
  presentUnexpectedFailure,
  reportAction,
} from './error-presentation';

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

const cases: Array<[string, Failure, FailureSurface, string, FailurePlacement]> = [
  // key: provider and storage causes in the options key section
  [
    'KeyProviderInvalid',
    {
      concept: 'key',
      subject: { keyId: 'opencode' },
      cause: { source: 'provider', code: 'invalid-key' },
    },
    'options-key',
    'API 金鑰無效。',
    'options-key',
  ],
  [
    'KeyStorageCorrupt',
    {
      concept: 'key',
      subject: { keyId: 'opencode' },
      cause: storageCause('corrupt', 'key:opencode', 'value: invalid_type'),
    },
    'options-key',
    'key:opencode無法讀取（value: invalid_type），已略過。',
    'options-key',
  ],
  [
    'KeyStorageCorruptNoDetail',
    {
      concept: 'key',
      subject: { keyId: 'opencode' },
      cause: storageCause('corrupt', 'key:opencode'),
    },
    'options-key',
    '無法存取API 金鑰，請稍後再試。',
    'options-key',
  ],
  [
    'KeyStorageQuota',
    {
      concept: 'key',
      subject: { keyId: 'gemini' },
      cause: storageCause('quota', 'key:gemini'),
    },
    'options-key',
    '儲存空間已滿，無法儲存key:gemini。',
    'options-key',
  ],
  [
    'KeyStorageUnavailable',
    {
      concept: 'key',
      subject: { keyId: 'gemini' },
      cause: unavailable,
    },
    'options-key',
    '無法存取API 金鑰，請稍後再試。',
    'options-key',
  ],

  // model-list: provider and storage causes in the popup and options model sections
  [
    'ModelListProviderInvalidPopup',
    {
      concept: 'model-list',
      subject: { provider: 'opencode-go' },
      cause: { source: 'provider', code: 'invalid-key' },
    },
    'popup-model',
    'API 金鑰無效。',
    'popup-model',
  ],
  [
    'ModelListProviderRateLimitPopup',
    {
      concept: 'model-list',
      subject: { provider: 'gemini' },
      cause: { source: 'provider', code: 'rate-limit', retryAfterMs: 1000 },
    },
    'popup-model',
    '已達請求上限，請稍後再試。',
    'popup-model',
  ],
  [
    'ModelListProviderTimeoutPopup',
    {
      concept: 'model-list',
      subject: { provider: 'gemini' },
      cause: { source: 'provider', code: 'timeout' },
    },
    'popup-model',
    '無法存取模型清單，請稍後再試。',
    'popup-model',
  ],
  [
    'ModelListProviderBadRequestOptions',
    {
      concept: 'model-list',
      subject: { provider: 'opencode-zen' },
      cause: { source: 'provider', code: 'bad-request' },
    },
    'options-model',
    '無法存取模型清單，請稍後再試。',
    'options-key',
  ],
  [
    'ModelListProviderProviderOptions',
    {
      concept: 'model-list',
      subject: { provider: 'opencode-zen' },
      cause: { source: 'provider', code: 'provider' },
    },
    'options-model',
    '無法存取模型清單，請稍後再試。',
    'options-key',
  ],
  [
    'ModelListStorageCorruptPopup',
    {
      concept: 'model-list',
      subject: { provider: 'opencode-go' },
      cause: corruptDetail,
    },
    'popup-model',
    'catalog:101無法讀取（name: too_small），已略過。',
    'popup-model',
  ],
  [
    'ModelListStorageQuotaOptions',
    {
      concept: 'model-list',
      subject: { provider: 'gemini' },
      cause: quota,
    },
    'options-model',
    '儲存空間已滿，無法儲存settings。',
    'options-key',
  ],
  [
    'ModelListStorageUnavailablePopup',
    {
      concept: 'model-list',
      subject: { provider: 'gemini' },
      cause: unavailable,
    },
    'popup-model',
    '無法存取模型清單，請稍後再試。',
    'popup-model',
  ],
  [
    'ModelListStorageUnavailableOptions',
    {
      concept: 'model-list',
      subject: { provider: 'gemini' },
      cause: unavailable,
    },
    'options-model',
    '無法存取模型清單，請稍後再試。',
    'options-key',
  ],
  [
    'ModelListStorageCorruptNoDetailKeyRow',
    {
      concept: 'model-list',
      subject: { provider: 'opencode-zen' },
      cause: corruptNoDetail,
    },
    'options-model',
    '無法存取模型清單，請稍後再試。',
    'options-key',
  ],

  // translation: provider cause on the hint line, storage cause on the storage line
  [
    'TranslationProviderInvalid',
    {
      concept: 'translation',
      cause: { source: 'provider', code: 'invalid-key' },
    },
    'popup-translation',
    'API 金鑰無效。',
    'popup-translation-hint',
  ],
  [
    'TranslationProviderRateLimit',
    {
      concept: 'translation',
      cause: { source: 'provider', code: 'rate-limit' },
    },
    'popup-translation',
    '已達請求上限，請稍後再試。',
    'popup-translation-hint',
  ],
  [
    'TranslationProviderRefused',
    {
      concept: 'translation',
      cause: { source: 'provider', code: 'refused' },
    },
    'popup-translation',
    '翻譯失敗，請稍後再試。',
    'popup-translation-hint',
  ],
  [
    'TranslationProviderTimeout',
    {
      concept: 'translation',
      cause: { source: 'provider', code: 'timeout' },
    },
    'popup-translation',
    '翻譯失敗，請稍後再試。',
    'popup-translation-hint',
  ],
  [
    'TranslationStorageCorrupt',
    {
      concept: 'translation',
      cause: corruptDetail,
    },
    'popup-translation',
    'catalog:101無法讀取（name: too_small），已略過。',
    'popup-translation-storage',
  ],
  [
    'TranslationStorageCorruptNoDetail',
    {
      concept: 'translation',
      cause: corruptNoDetail,
    },
    'popup-translation',
    '翻譯失敗，請稍後再試。',
    'popup-translation-storage',
  ],
  [
    'TranslationStorageQuota',
    {
      concept: 'translation',
      cause: quota,
    },
    'popup-translation',
    '儲存空間已滿，無法儲存settings。',
    'popup-translation-storage',
  ],
  [
    'TranslationStorageUnknown',
    {
      concept: 'translation',
      cause: storageCause('unknown', 'storage'),
    },
    'popup-translation',
    '翻譯失敗，請稍後再試。',
    'popup-translation-storage',
  ],

  // catalog, settings and episode-record causes by surface
  [
    'CatalogStorageCorrupt',
    {
      concept: 'catalog',
      subject: { site: 'kakuyomu', workId: '101' },
      cause: corruptDetail,
    },
    'options-catalog',
    'catalog:101無法讀取（name: too_small），已略過。',
    'options-catalog',
  ],
  [
    'CatalogStorageQuota',
    {
      concept: 'catalog',
      subject: { site: 'kakuyomu', workId: '101' },
      cause: quota,
    },
    'options-catalog',
    '儲存空間已滿，無法儲存settings。',
    'options-catalog',
  ],
  [
    'CatalogStorageUnavailable',
    {
      concept: 'catalog',
      subject: { site: 'narou', workId: 'n1234ab' },
      cause: unavailable,
    },
    'options-catalog',
    '無法存取譯文規則，請稍後再試。',
    'options-catalog',
  ],
  [
    'SettingsStorageCorrupt',
    {
      concept: 'settings',
      cause: storageCause('corrupt', 'settings', 'version: invalid_value'),
    },
    'options-page',
    'settings無法讀取（version: invalid_value），已略過。',
    'options-page',
  ],
  [
    'SettingsStorageQuota',
    {
      concept: 'settings',
      cause: quota,
    },
    'options-page',
    '儲存空間已滿，無法儲存settings。',
    'options-page',
  ],
  [
    'SettingsStorageUnavailableOptionsPage',
    {
      concept: 'settings',
      cause: unavailable,
    },
    'options-page',
    '無法存取設定，請稍後再試。',
    'options-page',
  ],
  [
    'SettingsStorageUnavailablePopup',
    {
      concept: 'settings',
      cause: unavailable,
    },
    'popup-translation',
    '翻譯失敗，請稍後再試。',
    'popup-translation-storage',
  ],
  [
    'EpisodeRecordStorageCorruptExport',
    {
      concept: 'episode-record',
      cause: storageCause('corrupt', 'translation:kakuyomu:101:202', 'version: invalid_value'),
    },
    'popup-export',
    'translation:kakuyomu:101:202無法讀取（version: invalid_value），已略過。',
    'popup-translation-export',
  ],
  [
    'EpisodeRecordStorageQuotaExport',
    {
      concept: 'episode-record',
      cause: storageCause('quota', 'translation:kakuyomu:101:202'),
    },
    'popup-export',
    '儲存空間已滿，無法儲存translation:kakuyomu:101:202。',
    'popup-translation-export',
  ],
  [
    'EpisodeRecordStorageUnavailable',
    {
      concept: 'episode-record',
      cause: unavailable,
    },
    'popup-translation',
    '翻譯失敗，請稍後再試。',
    'popup-translation-storage',
  ],

  // storage section
  [
    'StorageStorageCorrupt',
    {
      concept: 'storage',
      cause: corruptDetail,
    },
    'storage',
    'catalog:101無法讀取（name: too_small），已略過。',
    'storage',
  ],
  [
    'StorageStorageQuota',
    {
      concept: 'storage',
      cause: quota,
    },
    'storage',
    '儲存空間已滿，無法儲存settings。',
    'storage',
  ],
  [
    'StorageStorageUnavailable',
    {
      concept: 'storage',
      cause: unavailable,
    },
    'storage',
    '無法存取儲存空間，請稍後再試。',
    'storage',
  ],

  // popup action and export surfaces, with both cause sources
  [
    'ActionProviderProvider',
    {
      concept: 'translation',
      cause: { source: 'provider', code: 'provider' },
    },
    'popup-action',
    '翻譯失敗，請稍後再試。',
    'popup-translation-action',
  ],
  [
    'ActionStorageCorrupt',
    {
      concept: 'episode-record',
      cause: corruptDetail,
    },
    'popup-action',
    'catalog:101無法讀取（name: too_small），已略過。',
    'popup-translation-action',
  ],
  [
    'ExportProviderRateLimit',
    {
      concept: 'translation',
      cause: { source: 'provider', code: 'rate-limit' },
    },
    'popup-export',
    '已達請求上限，請稍後再試。',
    'popup-translation-export',
  ],
  [
    'OptionsPageProviderInvalid',
    {
      concept: 'key',
      subject: { keyId: 'opencode' },
      cause: { source: 'provider', code: 'invalid-key' },
    },
    'options-page',
    'API 金鑰無效。',
    'options-page',
  ],
  [
    'OptionsCatalogProviderRateLimit',
    {
      concept: 'translation',
      cause: { source: 'provider', code: 'rate-limit' },
    },
    'options-catalog',
    '已達請求上限，請稍後再試。',
    'options-catalog',
  ],
  [
    'StorageProviderInvalid',
    {
      concept: 'key',
      subject: { keyId: 'gemini' },
      cause: { source: 'provider', code: 'invalid-key' },
    },
    'storage',
    'API 金鑰無效。',
    'storage',
  ],
];

// TR-55, TR-90, FR-ERR-01, FR-STOR-01, UI-05, UI-14;
// C-08, C-09, C-12, C-13, C-14, C-34, C-43, C-44, C-50, C-77, C-78:
// every concept/cause and surface yield exact copy and placement.
test.each(cases)(
  'TestPresentFailure_%s_Read_MessageAndPlacement',
  (_case, failure, surface, expectedMessage, expectedPlacement) => {
    expect(presentFailure(failure, surface)).toEqual({
      placement: expectedPlacement,
      message: expectedMessage,
    });
  },
);

const unexpectedCases: Array<[string, FailureSurface, string, FailurePlacement]> = [
  ['PopupModel', 'popup-model', '無法存取模型清單，請稍後再試。', 'popup-model'],
  ['PopupTranslation', 'popup-translation', '翻譯失敗，請稍後再試。', 'popup-translation-hint'],
  ['PopupAction', 'popup-action', '翻譯失敗，請稍後再試。', 'popup-translation-action'],
  ['PopupExport', 'popup-export', '翻譯失敗，請稍後再試。', 'popup-translation-export'],
  ['OptionsKey', 'options-key', '無法存取API 金鑰，請稍後再試。', 'options-key'],
  ['OptionsModel', 'options-model', '無法存取模型清單，請稍後再試。', 'options-key'],
  ['OptionsPage', 'options-page', '無法存取設定，請稍後再試。', 'options-page'],
  ['OptionsCatalog', 'options-catalog', '無法存取譯文規則，請稍後再試。', 'options-catalog'],
  ['Storage', 'storage', '無法存取儲存空間，請稍後再試。', 'storage'],
];

// TR-90, UI-14; C-08, C-09, C-12, C-34, C-50, C-77, C-78:
// an unexpected non-domain exception uses C-77 with its surface resource, or C-12 in translation.
test.each(unexpectedCases)(
  'TestPresentUnexpectedFailure_%s_Read_FallbackPlacement',
  (_case, surface, expectedMessage, expectedPlacement) => {
    expect(presentUnexpectedFailure(surface)).toEqual({
      placement: expectedPlacement,
      message: expectedMessage,
    });
  },
);

const actionCases: Array<[string, () => Promise<void>, string[]]> = [
  ['Resolves', () => Promise.resolve(), []],
  ['Rejects', () => Promise.reject(new Error('boom')), ['無法存取設定，請稍後再試。']],
];

// TR-90, UI-14; C-08, C-77: an action reports its unexpected failure and settles; a success reports nothing.
test.each(actionCases)(
  'TestReportAction_%s_Reported_Settled',
  async (_case, action, expectedMessages) => {
    const messages: string[] = [];
    await expect(
      reportAction(action, 'options-page', (message) => messages.push(message)),
    ).resolves.toBeUndefined();
    expect(messages).toEqual(expectedMessages);
  },
);
