import { expect, test } from 'vitest';
import type { Failure } from '@/domain/failure';
import type { KeyId, ModelChoice, ProviderId } from '@/domain/provider';
import { DEFAULT_SETTINGS, type KeyHint } from '@/domain/settings';
import type { WorkerReply } from '@/messaging/protocol';
import {
  defaultProviderLabel,
  isKeyDraftValid,
  keyDeleteOutcome,
  keyHintText,
  type ModelListFailureMap,
  maskedKeyHint,
  mergedModels,
  modelKey,
  modelListRowError,
  modelOptions,
  nextModelListErrors,
  parseModelKey,
  settingsOutcome,
  trimmedKey,
} from './options-state';

/** A key hint, present or absent. */
function hint(present: boolean): KeyHint {
  return { version: 1, present, last4: present ? '1234' : '' };
}

// TR-68, TR-80: a key draft needs at least 4 characters after trimming.
test('TestIsKeyDraftValid_Drafts_Checked_Valid', () => {
  expect(isKeyDraftValid('')).toBe(false);
  expect(isKeyDraftValid('abc')).toBe(false);
  expect(isKeyDraftValid('abcd')).toBe(true);
  expect(isKeyDraftValid('  abcd  ')).toBe(true);
});

// FR-KEY-02, UI-36: a saved or replaced key is shown masked with its last 4 characters.
test('TestMaskedKeyHint_Hint_Read_Masked', () => {
  expect(maskedKeyHint(undefined)).toBe('');
  expect(maskedKeyHint(hint(false))).toBe('');
  const masked = maskedKeyHint(hint(true));
  expect(masked).toMatch(/^•+1234$/);
  expect(masked.length).toBeGreaterThan(4);
  const other = maskedKeyHint({ version: 1, present: true, last4: '5678' });
  expect(other).toMatch(/^•+5678$/);
  expect(other).not.toContain('1234');
});

// FR-KEY-01, FR-KEY-02, FR-UI-01, UI-11, UI-36; C-76: an unset key row shows C-76,
// and a present hint shows masked.
test('TestKeyHintText_Hint_Read_NotSetOrMasked', () => {
  expect(keyHintText(undefined)).toBe('未設定');
  expect(keyHintText(hint(false))).toBe('未設定');
  expect(keyHintText(hint(true))).toMatch(/^•+1234$/);
});

// FR-KEY-02, NFR-PRIV-02: even a hint carrying a key renders only its last 4 characters.
test('TestMaskedKeyHint_HintCarryingKey_Masked_KeyNotShown', () => {
  const leaky = { version: 1, present: true, last4: '1234', key: 'sk-secret-1234' } as KeyHint;
  const masked = maskedKeyHint(leaky);
  expect(masked).toContain('1234');
  expect(masked).not.toContain('sk-secret');
});

const keyDeleteCases: Array<[string, WorkerReply, string | null]> = [
  ['Ack', { type: 'ack' }, null],
  [
    'Corrupt',
    {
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
    },
    'key:opencode 無法讀取（value: invalid_type），已略過。',
  ],
  [
    'Unavailable',
    {
      type: 'failure',
      failure: {
        concept: 'key',
        subject: { keyId: 'opencode' },
        cause: {
          source: 'storage',
          code: 'unavailable',
          recordKey: 'key:opencode',
          detail: null,
        },
      },
    },
    '無法存取 API 金鑰，請稍後再試。',
  ],
];

// TR-44, TR-84, TR-90, UI-46; C-43, C-77: a key delete reply maps its storage failure to the key section message.
test.each(keyDeleteCases)('TestKeyDeleteOutcome_%s_Read_Message', (_case, reply, expected) => {
  expect(keyDeleteOutcome(reply)).toBe(expected);
});

// TDD-001 §10: an option value round-trips the provider and the model.
test('TestModelKey_Choice_Written_Parsed', () => {
  expect(modelKey({ provider: 'opencode-go', model: 'm1' })).toBe('opencode-go/m1');
  expect(parseModelKey('opencode-go/m1')).toEqual({ provider: 'opencode-go', model: 'm1' });
  expect(parseModelKey('opencode-go/m/1')).toEqual({ provider: 'opencode-go', model: 'm/1' });
  expect(parseModelKey('')).toBeNull();
  expect(parseModelKey('/m1')).toBeNull();
  expect(parseModelKey('nope/m1')).toBeNull();
});

// FR-KEY-14, FR-KEY-16: only the providers with a saved key and models contribute, in registry order.
test('TestMergedModels_Hints_Read_Groups', () => {
  const hints = { opencode: hint(true), gemini: hint(true), vercel: hint(true) };
  const lists = {
    'opencode-go': ['m1'],
    gemini: ['c1', 'c2'],
    'opencode-zen': ['g1'],
    vercel: ['v1'],
  };
  expect(mergedModels(['opencode-go', 'opencode-zen', 'gemini', 'vercel'], hints, lists)).toEqual([
    { provider: 'opencode-go', models: ['m1'] },
    { provider: 'opencode-zen', models: ['g1'] },
    { provider: 'gemini', models: ['c1', 'c2'] },
    { provider: 'vercel', models: ['v1'] },
  ]);
  expect(
    mergedModels(
      ['opencode-go', 'opencode-zen', 'gemini', 'vercel'],
      { opencode: hint(true), gemini: hint(false), vercel: hint(false) },
      lists,
    ),
  ).toEqual([
    { provider: 'opencode-go', models: ['m1'] },
    { provider: 'opencode-zen', models: ['g1'] },
  ]);
  expect(mergedModels(['opencode-go'], hints, {})).toEqual([]);
});

const defaultProviderLabelCases: Array<[string, ModelChoice | null, string]> = [
  ['OpenCodeGo', { provider: 'opencode-go', model: 'deepseek' }, 'opencode-go'],
  ['OpenCodeZen', { provider: 'opencode-zen', model: 'deepseek' }, 'opencode-zen'],
  ['Gemini', { provider: 'gemini', model: 'deepseek' }, 'gemini'],
  ['Vercel', { provider: 'vercel', model: 'deepseek' }, 'vercel'],
  ['Unset', null, '未選擇'],
];

// UI-58, FR-UI-01, FR-UI-04; C-62: the derived provider display shows the selected provider ID or C-62.
test.each(defaultProviderLabelCases)(
  'TestDefaultProviderLabel_%s_Read_ProviderOrUnset',
  (_case, active, expected) => {
    expect(defaultProviderLabel(active)).toBe(expected);
  },
);

// TDD-001 §10: the active model stays listed even when no saved key lists it.
test('TestModelOptions_ActiveMissing_Kept_Listed', () => {
  const groups = [{ provider: 'opencode-go' as const, models: ['m1'] }];
  expect(modelOptions(groups, null)).toEqual(groups);
  expect(modelOptions(groups, { provider: 'opencode-go', model: 'm1' })).toEqual(groups);
  expect(modelOptions(groups, { provider: 'opencode-go', model: 'm2' })).toEqual([
    { provider: 'opencode-go', models: ['m2', 'm1'] },
  ]);
  expect(modelOptions(groups, { provider: 'opencode-zen', model: 'g1' })).toEqual([
    ...groups,
    { provider: 'opencode-zen', models: ['g1'] },
  ]);
});

// TR-68, TR-80: the key is written without surrounding whitespace.
test('TestTrimmedKey_Draft_Read_Trimmed', () => {
  expect(trimmedKey('  sk-secret-1234  ')).toBe('sk-secret-1234');
});

const settingsCases: Array<[string, WorkerReply, ReturnType<typeof settingsOutcome>]> = [
  [
    'Stored',
    { type: 'settings', settings: { ...DEFAULT_SETTINGS, view: 'translation' } },
    { kind: 'stored', settings: { ...DEFAULT_SETTINGS, view: 'translation' } },
  ],
  [
    'NullDefaults',
    { type: 'settings', settings: null },
    { kind: 'stored', settings: DEFAULT_SETTINGS },
  ],
  [
    'Corrupt',
    {
      type: 'failure',
      failure: {
        concept: 'settings',
        cause: {
          source: 'storage',
          code: 'corrupt',
          recordKey: 'settings',
          detail: 'version: bad',
        },
      },
    },
    { kind: 'corrupt' },
  ],
  [
    'Unavailable',
    {
      type: 'failure',
      failure: {
        concept: 'settings',
        cause: {
          source: 'storage',
          code: 'unavailable',
          recordKey: 'settings',
          detail: null,
        },
      },
    },
    { kind: 'failed', message: '無法存取設定，請稍後再試。' },
  ],
];

// TR-44, TR-135, TR-90; C-08, C-77: a settings reply reads as stored, corrupt or failed.
test.each(settingsCases)('TestSettingsOutcome_%s_Read_Outcome', (_case, reply, expected) => {
  expect(settingsOutcome(reply)).toEqual(expected);
});

/** A model-list provider failure for one provider. */
function providerListFailure(
  provider: ProviderId,
  code: 'invalid-key' | 'rate-limit' | 'provider',
): Failure {
  return {
    concept: 'model-list',
    subject: { provider },
    cause: { source: 'provider', code },
  };
}

/** A model-list storage failure for one provider. */
function storageListFailure(
  provider: ProviderId,
  code: 'corrupt' | 'quota' | 'unavailable',
  detail: string | null = null,
): Failure {
  return {
    concept: 'model-list',
    subject: { provider },
    cause: { source: 'storage', code, recordKey: 'key:opencode', detail },
  };
}

const rowErrorCases: Array<
  [string, KeyId, string | undefined, ModelListFailureMap, string | null]
> = [
  [
    'KeyErrorWins',
    'opencode',
    'key row error',
    { 'opencode-go': providerListFailure('opencode-go', 'invalid-key') },
    'key row error',
  ],
  [
    'InvalidKeyOverCorrupt',
    'opencode',
    undefined,
    {
      'opencode-go': storageListFailure('opencode-go', 'corrupt', 'value: invalid_type'),
      'opencode-zen': providerListFailure('opencode-zen', 'invalid-key'),
    },
    'API 金鑰無效。',
  ],
  [
    'InvalidKeyOverRateLimit',
    'opencode',
    undefined,
    {
      'opencode-go': providerListFailure('opencode-go', 'rate-limit'),
      'opencode-zen': providerListFailure('opencode-zen', 'invalid-key'),
    },
    'API 金鑰無效。',
  ],
  [
    'InvalidKeyOverGeneric',
    'opencode',
    undefined,
    {
      'opencode-go': providerListFailure('opencode-go', 'provider'),
      'opencode-zen': providerListFailure('opencode-zen', 'invalid-key'),
    },
    'API 金鑰無效。',
  ],
  [
    'CorruptOverQuota',
    'opencode',
    undefined,
    {
      'opencode-go': storageListFailure('opencode-go', 'quota'),
      'opencode-zen': storageListFailure('opencode-zen', 'corrupt', 'value: invalid_type'),
    },
    'key:opencode 無法讀取（value: invalid_type），已略過。',
  ],
  [
    'CorruptOverRateLimit',
    'opencode',
    undefined,
    {
      'opencode-go': providerListFailure('opencode-go', 'rate-limit'),
      'opencode-zen': storageListFailure('opencode-zen', 'corrupt', 'value: invalid_type'),
    },
    'key:opencode 無法讀取（value: invalid_type），已略過。',
  ],
  [
    'QuotaOverRateLimit',
    'opencode',
    undefined,
    {
      'opencode-go': providerListFailure('opencode-go', 'rate-limit'),
      'opencode-zen': storageListFailure('opencode-zen', 'quota'),
    },
    '儲存空間已滿，無法儲存 key:opencode。',
  ],
  [
    'QuotaOverGeneric',
    'opencode',
    undefined,
    {
      'opencode-go': providerListFailure('opencode-go', 'provider'),
      'opencode-zen': storageListFailure('opencode-zen', 'quota'),
    },
    '儲存空間已滿，無法儲存 key:opencode。',
  ],
  [
    'RateLimitOverGeneric',
    'opencode',
    undefined,
    {
      'opencode-go': providerListFailure('opencode-go', 'provider'),
      'opencode-zen': providerListFailure('opencode-zen', 'rate-limit'),
    },
    '已達請求上限，請稍後再試。',
  ],
  [
    'GenericOnly',
    'opencode',
    undefined,
    { 'opencode-go': providerListFailure('opencode-go', 'provider') },
    '無法存取模型清單，請稍後再試。',
  ],
  [
    'CorruptWithoutDetailGeneric',
    'opencode',
    undefined,
    { 'opencode-go': storageListFailure('opencode-go', 'corrupt') },
    '無法存取模型清單，請稍後再試。',
  ],
  [
    'TieBreakProviderOrder',
    'opencode',
    undefined,
    {
      'opencode-zen': storageListFailure('opencode-zen', 'corrupt', 'value: too_small'),
      'opencode-go': storageListFailure('opencode-go', 'corrupt', 'value: invalid_type'),
    },
    'key:opencode 無法讀取（value: invalid_type），已略過。',
  ],
  [
    'GeminiUnaffectedByOpencode',
    'gemini',
    undefined,
    { 'opencode-go': providerListFailure('opencode-go', 'invalid-key') },
    null,
  ],
  [
    'VercelOwnFailure',
    'vercel',
    undefined,
    { vercel: providerListFailure('vercel', 'invalid-key') },
    'API 金鑰無效。',
  ],
  [
    'VercelUnaffectedByGemini',
    'vercel',
    undefined,
    { gemini: providerListFailure('gemini', 'invalid-key') },
    null,
  ],
];

// TR-64, TR-119, UI-46, UI-47, UI-25; C-09, C-13, C-14, C-43, C-44, C-77, C-78: one row alert follows the settled priority.
test.each(rowErrorCases)(
  'TestModelListRowError_%s_Read_PriorityCopy',
  (_case, keyId, keyError, listErrors, expected) => {
    expect(modelListRowError(keyId, keyError, listErrors)).toBe(expected);
  },
);

const goFailure = providerListFailure('opencode-go', 'provider');
const zenFailure = providerListFailure('opencode-zen', 'invalid-key');
const geminiFailure = providerListFailure('gemini', 'provider');
const vercelFailure = providerListFailure('vercel', 'provider');
const invalidKeyFailure = providerListFailure('opencode-go', 'invalid-key');

const nextErrorCases: Array<
  [
    string,
    ModelListFailureMap,
    ProviderId[],
    Array<{ provider: ProviderId; failure: Failure | null }>,
    ModelListFailureMap,
  ]
> = [
  [
    'SuccessClearsOnlyProvider',
    { 'opencode-go': goFailure, 'opencode-zen': zenFailure },
    ['opencode-go', 'opencode-zen'],
    [
      { provider: 'opencode-go', failure: null },
      { provider: 'opencode-zen', failure: zenFailure },
    ],
    { 'opencode-zen': zenFailure },
  ],
  [
    'UnkeyedProviderCleared',
    { 'opencode-go': goFailure, gemini: geminiFailure },
    ['gemini'],
    [{ provider: 'gemini', failure: null }],
    {},
  ],
  [
    'FailureReplacesProvider',
    { 'opencode-go': goFailure },
    ['opencode-go'],
    [{ provider: 'opencode-go', failure: invalidKeyFailure }],
    { 'opencode-go': invalidKeyFailure },
  ],
  [
    'MissingResultRetains',
    { 'opencode-go': goFailure },
    ['opencode-go'],
    [],
    { 'opencode-go': goFailure },
  ],
  [
    'VercelSuccessClearsVercelOnly',
    { vercel: vercelFailure, gemini: geminiFailure },
    ['gemini', 'vercel'],
    [
      { provider: 'gemini', failure: geminiFailure },
      { provider: 'vercel', failure: null },
    ],
    { gemini: geminiFailure },
  ],
];

// TR-119: a provider result clears or replaces only that provider and drops unkeyed providers.
test.each(nextErrorCases)(
  'TestNextModelListErrors_%s_Read_RetainsAndClears',
  (_case, previous, keyed, results, expected) => {
    expect(nextModelListErrors(previous, keyed, results)).toEqual(expected);
  },
);
