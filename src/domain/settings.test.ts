import { expect, test } from 'vitest';
import {
  apiKeyRecordKey,
  DEFAULT_SETTINGS,
  DEFAULT_TRANSLATION_STYLE,
  isValidKeyHint,
  type KeyHint,
  keyHintOf,
  keyHintRecordKey,
  mergeSettings,
  SETTINGS_KEY,
  type Settings,
  withDefaultModel,
  withDefaultStyle,
  withInitialView,
  withoutDefaultModel,
  withoutModelOfDeletedKey,
  withoutModelWithoutKey,
} from './settings';

const settings: Settings = {
  version: 2,
  view: 'bilingual',
  activeModel: null,
  defaultStyle: '預設風格',
};

/** A key hint, present or absent. */
function hint(present: boolean): KeyHint {
  return { version: 1, present, last4: present ? '1234' : '' };
}

// FR-VIEW-01, TR-21: a settings change keeps the record shape and the current values.
test('TestMergeSettings_Patch_Read_Merged', () => {
  expect(mergeSettings(DEFAULT_SETTINGS, { view: 'original' })).toEqual({
    version: 2,
    view: 'original',
    activeModel: null,
    defaultStyle: DEFAULT_TRANSLATION_STYLE,
  });
  const current: Settings = {
    version: 2,
    view: 'bilingual',
    activeModel: { provider: 'opencode-go', model: 'm1' },
    defaultStyle: DEFAULT_TRANSLATION_STYLE,
  };
  expect(mergeSettings(current, { view: 'translation' })).toEqual({
    ...current,
    view: 'translation',
  });
});

// FR-KEY-10, TR-61: saving a model writes the default provider and model pair.
test('TestWithDefaultModel_Model_Read_Default', () => {
  expect(withDefaultModel(DEFAULT_SETTINGS, 'opencode-go', 'm1')).toEqual({
    version: 2,
    view: 'bilingual',
    activeModel: { provider: 'opencode-go', model: 'm1' },
    defaultStyle: DEFAULT_TRANSLATION_STYLE,
  });
  const current: Settings = {
    version: 2,
    view: 'translation',
    activeModel: { provider: 'opencode-go', model: 'm1' },
    defaultStyle: DEFAULT_TRANSLATION_STYLE,
  };
  expect(withDefaultModel(current, 'opencode-zen', 'g1')).toEqual({
    ...current,
    activeModel: { provider: 'opencode-zen', model: 'g1' },
  });
});

const defaultStyleCases: Array<[string, string | null, string | null]> = [
  ['Empty', '', null],
  ['Whitespace', '   ', null],
  ['Null', null, null],
  ['Text', '冷靜', '冷靜'],
];

// FR-KEY-10, TR-116: clearing the default model writes null.
test('TestWithoutDefaultModel_ActiveModel_Read_Null', () => {
  const current: Settings = {
    ...settings,
    activeModel: { provider: 'opencode-go', model: 'm1' },
  };
  const cleared = withoutDefaultModel(current);
  expect(cleared).toEqual({ ...current, activeModel: null });
  expect(cleared).not.toBe(current);
  expect(withoutDefaultModel(cleared)).toEqual({ ...cleared, activeModel: null });
});

// FR-CAT-06: a blank default style is stored as null, and text is kept.
test.each(defaultStyleCases)(
  'TestWithDefaultStyle_%s_Read_Normalised',
  (_case, value, expected) => {
    expect(withDefaultStyle(DEFAULT_SETTINGS, value).defaultStyle).toBe(expected);
  },
);

// FR-VIEW-03: the initial view is written and read back.
test('TestWithInitialView_View_Read_Initial', () => {
  const written = withInitialView(DEFAULT_SETTINGS, 'translation');
  expect(written.view).toBe('translation');
  expect(mergeSettings(written, {}).view).toBe('translation');
});

// FR-KEY-09, TR-131: deleting the shared OpenCode key clears a Go or Zen default, not Gemini.
test('TestWithoutModelOfDeletedKey_ActiveDeleted_Read_Cleared', () => {
  const go: Settings = {
    ...settings,
    activeModel: { provider: 'opencode-go', model: 'm1' },
  };
  expect(withoutModelOfDeletedKey(go, 'opencode')).toEqual({ ...go, activeModel: null });
  expect(withoutModelOfDeletedKey(go, 'gemini')).toEqual(go);
  const zen: Settings = {
    ...settings,
    activeModel: { provider: 'opencode-zen', model: 'm1' },
  };
  expect(withoutModelOfDeletedKey(zen, 'opencode')).toEqual({ ...zen, activeModel: null });
  const gemini: Settings = {
    ...settings,
    activeModel: { provider: 'gemini', model: 'g1' },
  };
  expect(withoutModelOfDeletedKey(gemini, 'opencode')).toEqual(gemini);
  expect(withoutModelOfDeletedKey(gemini, 'gemini')).toEqual({ ...gemini, activeModel: null });
  const vercel: Settings = {
    ...settings,
    activeModel: { provider: 'vercel', model: 'v1' },
  };
  expect(withoutModelOfDeletedKey(vercel, 'gemini')).toEqual(vercel);
  expect(withoutModelOfDeletedKey(vercel, 'vercel')).toEqual({ ...vercel, activeModel: null });
  const withoutActive = { ...go, activeModel: null };
  expect(withoutModelOfDeletedKey(withoutActive, 'opencode')).toEqual(withoutActive);
});

// FR-KEY-05, TR-62: an active model whose provider has no saved key is cleared.
test('TestWithoutModelWithoutKey_KeylessActive_Read_Cleared', () => {
  const current: Settings = {
    version: 2,
    view: 'bilingual',
    activeModel: { provider: 'opencode-go', model: 'm1' },
    defaultStyle: DEFAULT_TRANSLATION_STYLE,
  };
  expect(withoutModelWithoutKey(current, { opencode: hint(false) })).toEqual({
    ...current,
    activeModel: null,
  });
  const unchanged = withoutModelWithoutKey(current, { opencode: hint(true) });
  expect(unchanged).toEqual(current);
  expect(unchanged).not.toBe(current);
  expect(withoutModelWithoutKey(current, { gemini: hint(true) })).toEqual({
    ...current,
    activeModel: null,
  });
  const vercel: Settings = {
    ...current,
    activeModel: { provider: 'vercel', model: 'v1' },
  };
  expect(withoutModelWithoutKey(vercel, { vercel: hint(true) })).toEqual(vercel);
  expect(withoutModelWithoutKey(vercel, { vercel: hint(false) })).toEqual({
    ...vercel,
    activeModel: null,
  });
  const withoutActive = { ...current, activeModel: null };
  expect(withoutModelWithoutKey(withoutActive, {})).toEqual(withoutActive);
});

// TR-133: the default record reads the shipped text.
test('TestDefaultSettings_NoRecord_Read_ShippedText', () => {
  expect(DEFAULT_SETTINGS.defaultStyle).toBe(DEFAULT_TRANSLATION_STYLE);
});

// FR-CAT-06, TR-133: the shipped default style is the confirmed Traditional Chinese (Taiwan) style.
test('TestDefaultTranslationStyle_NoInput_Shipped_IsTaiwanTraditionalChinese', () => {
  expect(DEFAULT_TRANSLATION_STYLE).toContain(
    '請將日本網路小說的散文翻譯成**自然、道地的臺灣繁體中文**',
  );
  expect(DEFAULT_TRANSLATION_STYLE).not.toContain('Translate Japanese web novel prose into');
});

const hintCases: Array<[string, string | null, KeyHint]> = [
  ['Absent', null, { version: 1, present: false, last4: '' }],
  ['Key', 'sk-secret-1234', { version: 1, present: true, last4: '1234' }],
  ['ShortKey', 'abc', { version: 1, present: true, last4: '' }],
  ['EmptyKey', '', { version: 1, present: true, last4: '' }],
];

// TR-24: no key gives the absent hint, and a key keeps its last 4 characters.
test.each(hintCases)('TestKeyHintOf_%s_Read_Hint', (_case, key, expected) => {
  expect(keyHintOf(key)).toEqual(expected);
});

const hintShapeCases: Array<[string, KeyHint, boolean]> = [
  ['Absent', { version: 1, present: false, last4: '' }, true],
  ['Present', { version: 1, present: true, last4: '1234' }, true],
  ['ShortLast4', { version: 1, present: true, last4: 'abc' }, false],
  ['LongLast4', { version: 1, present: true, last4: 'abcde' }, false],
  ['AbsentWithLast4', { version: 1, present: false, last4: '1234' }, false],
];

// TR-24: a hint is present with exactly 4 characters, or absent with none.
test.each(hintShapeCases)(
  'TestIsValidKeyHint_%s_Checked_MatchesShape',
  (_case, value, expected) => {
    expect(isValidKeyHint(value)).toBe(expected);
  },
);

// TR-22: the settings record has a fixed key.
test('TestSettingsKey_NoInput_Read_IsSettings', () => {
  expect(SETTINGS_KEY).toBe('settings');
});

// TR-22, FR-KEY-01, FR-KEY-06: an API key is stored under its key ID.
test('TestAPIKeyRecordKey_KeyID_Computed_Prefixed', () => {
  expect(apiKeyRecordKey('opencode')).toBe('key:opencode');
  expect(apiKeyRecordKey('gemini')).toBe('key:gemini');
  expect(apiKeyRecordKey('vercel')).toBe('key:vercel');
});

// TR-22, FR-KEY-01, FR-KEY-06: a key hint is stored under its key ID.
test('TestKeyHintRecordKey_KeyID_Computed_Prefixed', () => {
  expect(keyHintRecordKey('opencode')).toBe('keyHint:opencode');
  expect(keyHintRecordKey('gemini')).toBe('keyHint:gemini');
  expect(keyHintRecordKey('vercel')).toBe('keyHint:vercel');
});
