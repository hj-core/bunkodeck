import { expect, test } from 'vitest';
import type { Failure } from '@/domain/failure';
import type { SessionReply, SessionState } from '@/messaging/protocol';
import {
  availableProviders,
  canExport,
  contextStorageHint,
  exportOutcome,
  hasAnyKey,
  hintIsError,
  hintOf,
  keyPromptOf,
  popupState,
  primaryLabel,
  progressText,
  refusalText,
  runStorageHint,
  startDisabled,
  unreachableText,
} from './popup-state';

const absentHints: SessionState['keyHints'] = {
  opencode: { version: 1, present: false, last4: '' },
  gemini: { version: 1, present: false, last4: '' },
  vercel: { version: 1, present: false, last4: '' },
};

const opencodeHint: SessionState['keyHints'] = {
  opencode: { version: 1, present: true, last4: '1234' },
  gemini: { version: 1, present: false, last4: '' },
  vercel: { version: 1, present: false, last4: '' },
};

const idle: SessionState = {
  site: 'kakuyomu',
  workId: '101',
  workTitle: '作品名',
  phase: 'idle',
  done: 1,
  total: 2,
  refusedItemIds: [],
  hasStoredTranslation: false,
  storedTranslationIsStale: false,
  view: 'bilingual',
  selectedProvider: 'opencode-go',
  activeModel: { provider: 'opencode-go', model: 'm1' },
  keyHints: opencodeHint,
  catalogName: null,
  runFailure: null,
  contextFailure: null,
};

const providerFailure = (code: 'invalid-key' | 'rate-limit' | 'provider'): Failure => ({
  concept: 'translation',
  cause: { source: 'provider', code },
});

// FR-SITE-01, TR-31: an absent or unsupported page resolves to the unsupported state.
test('TestPopupState_NoSession_Read_Unsupported', () => {
  expect(popupState(null)).toEqual({ kind: 'unsupported' });
});

// TR-31: a session answer means the episode state.
test('TestPopupState_Session_Read_Episode', () => {
  expect(popupState(idle)).toEqual({ kind: 'episode', session: idle });
});

const labelCases: Array<[string, SessionState, string]> = [
  ['IdleNoStored', idle, '翻譯此章節'],
  ['IdleStored', { ...idle, hasStoredTranslation: true }, '重新翻譯'],
  ['FinishingNoStored', { ...idle, phase: 'finishing' }, '翻譯此章節'],
  ['FinishingStored', { ...idle, phase: 'finishing', hasStoredTranslation: true }, '重新翻譯'],
  ['RunningNoStored', { ...idle, phase: 'running' }, '停止翻譯'],
  ['RunningStored', { ...idle, phase: 'running', hasStoredTranslation: true }, '停止翻譯'],
];

// UI-19; C-01, C-02, C-31: the primary control shows Stop while running,
// Refresh with a stored translation, else Translate.
test.each(labelCases)('TestPrimaryLabel_%s_Read_Label', (_case, session, expected) => {
  expect(primaryLabel(session)).toBe(expected);
});

// UI-19, FR-KEY-11, TR-77: the primary control is disabled without a key, selection or with an
// invalid-key failure; Stop stays enabled during a run, and finishing disables it.
test('TestStartDisabled_States_Read_DisabledRules', () => {
  expect(startDisabled(idle)).toBe(false);
  expect(startDisabled({ ...idle, phase: 'running' }, true)).toBe(false);
  expect(startDisabled({ ...idle, phase: 'finishing' })).toBe(true);
  expect(startDisabled({ ...idle, phase: 'finishing', hasStoredTranslation: true })).toBe(true);
  expect(startDisabled({ ...idle, keyHints: absentHints })).toBe(true);
  expect(startDisabled({ ...idle, selectedProvider: null, activeModel: null })).toBe(true);
  expect(startDisabled({ ...idle, activeModel: null })).toBe(true);
  expect(startDisabled(idle, true)).toBe(true);
});

// FR-CACHE-08, UI-03, UI-08, UI-14, TR-90; C-12, C-36: the translation hint is a provider failure,
// then the stale hint while no run is in flight; only the stale hint is non-error.
test('TestHintOf_States_Read_OneHint', () => {
  expect(hintOf(idle)).toBeNull();
  expect(hintOf({ ...idle, storedTranslationIsStale: true })).toBe('原文已更新');
  expect(hintOf({ ...idle, storedTranslationIsStale: true, phase: 'running' })).toBeNull();
  expect(
    hintOf({ ...idle, storedTranslationIsStale: true, runFailure: providerFailure('provider') }),
  ).toBe('翻譯失敗，請稍後再試。');
  expect(
    hintOf({
      ...idle,
      storedTranslationIsStale: true,
      contextFailure: providerFailure('provider'),
    }),
  ).toBe('翻譯失敗，請稍後再試。');
  expect(hintIsError({ ...idle, storedTranslationIsStale: true })).toBe(false);
  expect(hintIsError({ ...idle, runFailure: providerFailure('provider') })).toBe(true);
  expect(hintIsError({ ...idle, contextFailure: providerFailure('provider') })).toBe(true);
});

// FR-KEY-04, TR-38, UI-20; C-27: the key prompt shows only when no key is set.
test('TestKeyPromptOf_KeyAbsent_Read_C27', () => {
  expect(keyPromptOf(idle)).toBeNull();
  expect(keyPromptOf({ ...idle, keyHints: absentHints })).toBe('請先設定 API 金鑰。');
  expect(
    keyPromptOf({
      ...idle,
      keyHints: { ...absentHints, gemini: { version: 1, present: true, last4: '5678' } },
    }),
  ).toBeNull();
});

// FR-KEY-04, FR-KEY-14: a key hint is present when any key is saved.
test('TestHasAnyKey_Hints_Read_Presence', () => {
  expect(hasAnyKey(absentHints)).toBe(false);
  expect(hasAnyKey(opencodeHint)).toBe(true);
  expect(hasAnyKey({ ...absentHints, gemini: { version: 1, present: true, last4: '5678' } })).toBe(
    true,
  );
  expect(hasAnyKey({ ...absentHints, vercel: { version: 1, present: true, last4: '5678' } })).toBe(
    true,
  );
});

// FR-KEY-14, UI-20: the popup provider list keeps only keyed providers in order.
test('TestAvailableProviders_Hints_Read_KeyedProvidersInOrder', () => {
  const providers = ['opencode-go', 'opencode-zen', 'gemini', 'vercel'] as const;
  expect(availableProviders(providers, opencodeHint)).toEqual(['opencode-go', 'opencode-zen']);
  expect(
    availableProviders(providers, {
      opencode: { version: 1, present: false, last4: '' },
      gemini: { version: 1, present: true, last4: '5678' },
      vercel: { version: 1, present: true, last4: '6789' },
    }),
  ).toEqual(['gemini', 'vercel']);
  expect(availableProviders(providers, absentHints)).toEqual([]);
});

const storageCases: Array<[string, Failure | null, string | null]> = [
  ['None', null, null],
  [
    'CorruptWithDetail',
    {
      concept: 'translation',
      cause: {
        source: 'storage',
        code: 'corrupt',
        recordKey: 'catalog:101',
        detail: 'terms.0: invalid_type',
      },
    },
    'catalog:101 無法讀取（terms.0: invalid_type），已略過。',
  ],
  [
    'CorruptWithoutDetail',
    {
      concept: 'translation',
      cause: { source: 'storage', code: 'corrupt', recordKey: 'catalog:101', detail: null },
    },
    '翻譯失敗，請稍後再試。',
  ],
  [
    'Quota',
    {
      concept: 'translation',
      cause: { source: 'storage', code: 'quota', recordKey: 'settings', detail: null },
    },
    '儲存空間已滿，無法儲存 settings。',
  ],
  [
    'Unavailable',
    {
      concept: 'translation',
      cause: { source: 'storage', code: 'unavailable', recordKey: 'storage', detail: null },
    },
    '翻譯失敗，請稍後再試。',
  ],
  [
    'Unknown',
    {
      concept: 'translation',
      cause: { source: 'storage', code: 'unknown', recordKey: 'storage', detail: null },
    },
    '翻譯失敗，請稍後再試。',
  ],
  [
    'EpisodeRecordUnavailable',
    {
      concept: 'episode-record',
      cause: {
        source: 'storage',
        code: 'unavailable',
        recordKey: 'translation:kakuyomu:101:202',
        detail: null,
      },
    },
    '無法存取翻譯，請稍後再試。',
  ],
  [
    'SettingsUnavailable',
    {
      concept: 'settings',
      cause: { source: 'storage', code: 'unavailable', recordKey: 'settings', detail: null },
    },
    '無法存取設定，請稍後再試。',
  ],
];

// FR-STOR-01, FR-STOR-02, TR-44, TR-55, TR-84, TR-90, UI-08, UI-14;
// C-08, C-12, C-43, C-44, C-70, C-77: each run storage failure maps to its line, and C-43 needs a detail.
test.each(storageCases)('TestRunStorageHint_%s_Read_Line', (_case, runFailure, expected) => {
  expect(runStorageHint({ ...idle, runFailure })).toBe(expected);
});

// TR-54, TR-55, TR-84, TR-90, UI-08, UI-14; C-43: the context's storage failure has its own line.
test('TestContextStorageHint_CorruptRecord_Read_OwnLine', () => {
  const failure: Failure = {
    concept: 'episode-record',
    cause: {
      source: 'storage',
      code: 'corrupt',
      recordKey: 'settings',
      detail: 'version: bad',
    },
  };
  expect(contextStorageHint({ ...idle, contextFailure: failure })).toContain('settings');
  expect(contextStorageHint(idle)).toBeNull();
});

// TR-54, TR-55, TR-84, TR-90, UI-08, UI-14; C-43: an identical run and context storage message renders once.
test('TestContextStorageHint_RepeatedRunMessage_Read_Null', () => {
  const failure: Failure = {
    concept: 'episode-record',
    cause: {
      source: 'storage',
      code: 'corrupt',
      recordKey: 'translation:kakuyomu:101:202',
      detail: 'version: invalid_value',
    },
  };
  const session = { ...idle, runFailure: failure, contextFailure: failure };
  expect(runStorageHint(session)).toBe(
    'translation:kakuyomu:101:202 無法讀取（version: invalid_value），已略過。',
  );
  expect(contextStorageHint(session)).toBeNull();
});

// TR-54, TR-55, TR-84, TR-90, UI-08, UI-14; C-43, C-44: a different run and context storage message keeps both lines.
test('TestContextStorageHint_DifferentRunMessage_Read_OwnLine', () => {
  const runFailure: Failure = {
    concept: 'translation',
    cause: { source: 'storage', code: 'quota', recordKey: 'settings', detail: null },
  };
  const contextFailure: Failure = {
    concept: 'episode-record',
    cause: {
      source: 'storage',
      code: 'corrupt',
      recordKey: 'settings',
      detail: 'version: bad',
    },
  };
  const session = { ...idle, runFailure, contextFailure };
  expect(runStorageHint(session)).toBe('儲存空間已滿，無法儲存 settings。');
  expect(contextStorageHint(session)).toBe('settings 無法讀取（version: bad），已略過。');
});

// FR-TRANS-04, UI-08; C-17: progress fills the count.
test('TestProgressText_Count_Read_Filled', () => {
  expect(progressText(idle)).toBe('翻譯進度 1/2');
});

// FR-ERR-02, UI-08; C-28: a refused item shows the summary line.
test('TestRefusalText_Refused_Read_C28', () => {
  expect(refusalText(idle)).toBeNull();
  expect(refusalText({ ...idle, refusedItemIds: ['202:0'] })).toBe('此段無法翻譯。');
});

// FR-SITE-01, FR-SITE-02, UI-08; C-12, C-15: an unreachable script reports C-12 on a supported page and C-15 otherwise.
test('TestUnreachableText_Page_Read_Message', () => {
  expect(unreachableText(true)).toBe('翻譯失敗，請稍後再試。');
  expect(unreachableText(false)).toBe('不支援此頁面。');
});

// FR-SITE-01, TR-31, UI-08; C-15: a matched non-episode page reads as unsupported, not as a failure.
test('TestUnreachableText_MatchedNonEpisode_Read_Unsupported', () => {
  expect(unreachableText(true, true)).toBe('不支援此頁面。');
});

// FR-EXPORT-05, TR-78, UI-19: the controls follow hasStoredTranslation.
test('TestCanExport_Stored_Read_Enabled', () => {
  expect(canExport({ ...idle, hasStoredTranslation: false })).toBe(false);
  expect(canExport({ ...idle, hasStoredTranslation: true })).toBe(true);
});

const exportCases: Array<[string, SessionReply | undefined, ReturnType<typeof exportOutcome>]> = [
  [
    'File',
    { type: 'export', file: { name: 'episode-kakuyomu-101-202.html', text: '<p>訳</p>' } },
    { kind: 'download', name: 'episode-kakuyomu-101-202.html', text: '<p>訳</p>' },
  ],
  ['NullFile', { type: 'export', file: null }, { kind: 'reread' }],
  [
    'StorageFailure',
    {
      type: 'failure',
      failure: {
        concept: 'episode-record',
        cause: {
          source: 'storage',
          code: 'corrupt',
          recordKey: 'catalog:101',
          detail: 'name: too_small',
        },
      },
    },
    { kind: 'error', message: 'catalog:101 無法讀取（name: too_small），已略過。' },
  ],
  ['NoReply', undefined, { kind: 'reread' }],
];

// FR-EXPORT-01, FR-EXPORT-05, TR-128, TR-78; C-43: an export reply maps to its popup action.
test.each(exportCases)('TestExportOutcome_%s_Read_Outcome', (_case, reply, expected) => {
  expect(exportOutcome(reply)).toEqual(expected);
});
