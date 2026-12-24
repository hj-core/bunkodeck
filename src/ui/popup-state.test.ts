import { expect, test } from 'vitest';
import type { SessionReply, SessionState } from '@/messaging/protocol';
import {
  canExport,
  contextStorageHint,
  exportOutcome,
  hintOf,
  keyPromptOf,
  modelListErrorCopy,
  popupState,
  primaryLabel,
  progressText,
  refusalText,
  runStorageHint,
  startDisabled,
  unreachableText,
} from './popup-state';

const idle: SessionState = {
  site: 'kakuyomu',
  workId: '101',
  phase: 'idle',
  done: 1,
  total: 2,
  error: null,
  refusedParagraphIds: [],
  hasStoredTranslation: false,
  storedTranslationIsStale: false,
  view: 'bilingual',
  activeModel: null,
  keyPresent: true,
  catalogName: null,
  runStorageError: null,
  contextStorageError: null,
};

// FR-SITE-01: no session answer means the unsupported state.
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

// TR-31: the primary control shows Stop while running, Refresh with a stored translation, else Translate.
test.each(labelCases)('TestPrimaryLabel_%s_Read_Label', (_case, session, expected) => {
  expect(primaryLabel(session)).toBe(expected);
});

// TR-31: the primary control is disabled while a finished run is still writing.
test('TestStartDisabled_Finishing_Read_Disabled', () => {
  expect(startDisabled(idle)).toBe(false);
  expect(startDisabled({ ...idle, phase: 'running' })).toBe(false);
  expect(startDisabled({ ...idle, phase: 'finishing' })).toBe(true);
  expect(startDisabled({ ...idle, phase: 'finishing', hasStoredTranslation: true })).toBe(true);
});

const modelListErrors: Array<[string, Parameters<typeof modelListErrorCopy>[0], string]> = [
  ['InvalidKey', 'invalid-key', 'API 金鑰無效。'],
  ['RateLimit', 'rate-limit', '已達請求上限，請稍後再試。'],
  ['Timeout', 'timeout', '翻譯失敗，請稍後再試。'],
  ['Provider', 'provider', '翻譯失敗，請稍後再試。'],
  ['BadRequest', 'bad-request', '翻譯失敗，請稍後再試。'],
  ['Refused', 'refused', '翻譯失敗，請稍後再試。'],
];

// TR-21: a model-list failure maps C-13/C-14/C-12 and never C-28.
test.each(modelListErrors)('TestModelListErrorCopy_%s_Read_Message', (_case, code, expected) => {
  expect(modelListErrorCopy(code)).toBe(expected);
});

// TR-45: the translation hint is the error, then the stale hint while no run is in flight.
test('TestHintOf_States_Read_OneHint', () => {
  expect(hintOf(idle)).toBeNull();
  expect(hintOf({ ...idle, storedTranslationIsStale: true })).toBe('原文已更新');
  expect(hintOf({ ...idle, storedTranslationIsStale: true, phase: 'running' })).toBeNull();
  expect(hintOf({ ...idle, storedTranslationIsStale: true, error: 'provider' })).toBe(
    '翻譯失敗，請稍後再試。',
  );
});

// FR-KEY-04, TR-38: the key prompt shows only when no key is set.
test('TestKeyPromptOf_KeyAbsent_Read_C27', () => {
  expect(keyPromptOf(idle)).toBeNull();
  expect(keyPromptOf({ ...idle, keyPresent: false })).toBe('請先設定 API 金鑰。');
});

const storageCases: Array<[string, SessionState['runStorageError'], string | null]> = [
  ['None', null, null],
  [
    'CorruptWithDetail',
    { code: 'corrupt', recordKey: 'catalog:101', detail: 'terms.0: invalid_type' },
    'catalog:101無法讀取（terms.0: invalid_type），已略過。',
  ],
  [
    'CorruptWithoutDetail',
    { code: 'corrupt', recordKey: 'catalog:101', detail: null },
    '翻譯失敗，請稍後再試。',
  ],
  [
    'Quota',
    { code: 'quota', recordKey: 'settings', detail: null },
    '儲存空間已滿，無法儲存settings。',
  ],
  [
    'Unavailable',
    { code: 'unavailable', recordKey: 'storage', detail: null },
    '翻譯失敗，請稍後再試。',
  ],
  ['Unknown', { code: 'unknown', recordKey: 'storage', detail: null }, '翻譯失敗，請稍後再試。'],
];

// FR-STOR-01: each storage failure maps to its line, and C-43 needs a detail.
test.each(storageCases)('TestRunStorageHint_%s_Read_Line', (_case, runStorageError, expected) => {
  expect(runStorageHint({ ...idle, runStorageError })).toBe(expected);
});

// TR-31: the context's storage failure has its own line.
test('TestContextStorageHint_CorruptRecord_Read_OwnLine', () => {
  const failure = { code: 'corrupt' as const, recordKey: 'settings', detail: 'version: bad' };
  expect(contextStorageHint({ ...idle, contextStorageError: failure })).toContain('settings');
  expect(contextStorageHint(idle)).toBeNull();
});

// FR-TRANS-04: progress fills the count.
test('TestProgressText_Count_Read_Filled', () => {
  expect(progressText(idle)).toBe('翻譯進度 1/2');
});

// FR-ERR-02: a refused paragraph shows the summary line.
test('TestRefusalText_Refused_Read_C28', () => {
  expect(refusalText(idle)).toBeNull();
  expect(refusalText({ ...idle, refusedParagraphIds: ['202:0'] })).toBe('此段無法翻譯。');
});

// FR-SITE-01: an unreachable script reports C-12 on a supported page and C-15 otherwise.
test('TestUnreachableText_Page_Read_Message', () => {
  expect(unreachableText(true)).toBe('翻譯失敗，請稍後再試。');
  expect(unreachableText(false)).toBe('不支援此頁面。');
});

// FR-SITE-01: a matched non-episode page reads as unsupported, not as a failure.
test('TestUnreachableText_MatchedNonEpisode_Read_Unsupported', () => {
  expect(unreachableText(true, true)).toBe('不支援此頁面。');
});

// FR-EXPORT-01: the controls follow hasStoredTranslation.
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
    'StorageError',
    {
      type: 'storageError',
      failure: { code: 'corrupt', recordKey: 'catalog:101', detail: 'name: too_small' },
    },
    { kind: 'error', message: 'catalog:101無法讀取（name: too_small），已略過。' },
  ],
  ['NoReply', undefined, { kind: 'reread' }],
];

// FR-EXPORT-01, TR-31: an export reply maps to its popup action.
test.each(exportCases)('TestExportOutcome_%s_Read_Outcome', (_case, reply, expected) => {
  expect(exportOutcome(reply)).toEqual(expected);
});
