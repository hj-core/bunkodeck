import { expect, test } from 'vitest';
import {
  DEFAULT_SETTINGS,
  DEFAULT_TRANSLATION_STYLE,
  type KeyHint,
  mergeSettings,
  type Settings,
  withDefaultModel,
  withDefaultStyle,
  withInitialView,
  withoutModelOfDeletedKey,
  withoutUnbackedModel,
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

// TR-21: a settings change keeps the record shape and the current values.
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

// FR-KEY-01, FR-KEY-05: saving a model writes the default provider and model pair.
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

// FR-KEY-03: deleting the active key clears the default model.
test('TestWithoutModelOfDeletedKey_ActiveDeleted_Read_Cleared', () => {
  const current: Settings = {
    ...settings,
    activeModel: { provider: 'opencode-go', model: 'm1' },
  };
  expect(withoutModelOfDeletedKey(current, 'opencode-go')).toEqual({
    ...current,
    activeModel: null,
  });
  const unchanged = withoutModelOfDeletedKey(current, 'opencode-zen');
  expect(unchanged).toEqual(current);
  expect(unchanged).not.toBe(current);
  const withoutActive = { ...current, activeModel: null };
  expect(withoutModelOfDeletedKey(withoutActive, 'opencode-go')).toEqual(withoutActive);
});

// FR-KEY-03: an active model whose provider has no saved key is cleared.
test('TestWithoutUnbackedModel_KeylessActive_Read_Cleared', () => {
  const current: Settings = {
    version: 2,
    view: 'bilingual',
    activeModel: { provider: 'opencode-go', model: 'm1' },
    defaultStyle: DEFAULT_TRANSLATION_STYLE,
  };
  expect(withoutUnbackedModel(current, { 'opencode-go': hint(false) })).toEqual({
    ...current,
    activeModel: null,
  });
  const unchanged = withoutUnbackedModel(current, { 'opencode-go': hint(true) });
  expect(unchanged).toEqual(current);
  expect(unchanged).not.toBe(current);
  const withoutActive = { ...current, activeModel: null };
  expect(withoutUnbackedModel(withoutActive, {})).toEqual(withoutActive);
});

// TR-50: the default record reads the shipped text.
test('TestDefaultSettings_NoRecord_Read_ShippedText', () => {
  expect(DEFAULT_SETTINGS.defaultStyle).toBe(DEFAULT_TRANSLATION_STYLE);
});
