import { expect, test } from 'vitest';
import type { ModelChoice } from '@/domain/provider';
import type { KeyHint, Settings } from '@/domain/settings';
import { DEFAULT_TRANSLATION_STYLE } from '@/domain/settings';
import {
  attempted,
  isKeyValid,
  keyToWrite,
  maskedKey,
  mergedModels,
  mergeSettings,
  modelKey,
  modelOptions,
  parseModelKey,
  withDefaultModel,
  withDefaultStyle,
  withInitialView,
  withoutModelOfDeletedKey,
  withoutUnbackedModel,
} from './options-state';

/** A key hint, present or absent. */
function hint(present: boolean): KeyHint {
  return { version: 1, present, last4: present ? '1234' : '' };
}

// TR-06: a key draft needs at least 4 characters after trimming.
test('TestIsKeyValid_Drafts_Checked_Valid', () => {
  expect(isKeyValid('')).toBe(false);
  expect(isKeyValid('abc')).toBe(false);
  expect(isKeyValid('abcd')).toBe(true);
  expect(isKeyValid('  abcd  ')).toBe(true);
});

// FR-KEY-02: a saved or replaced key is shown masked with its last 4 characters.
test('TestMaskedKey_Hint_Read_Masked', () => {
  expect(maskedKey(undefined)).toBe('');
  expect(maskedKey(hint(false))).toBe('');
  expect(maskedKey(hint(true))).toBe('••••••••1234');
  expect(maskedKey({ version: 1, present: true, last4: '5678' })).toBe('••••••••5678');
});

// NFR-PRIV-02: even a hint carrying a key renders only its last 4 characters.
test('TestMaskedKey_HintCarryingKey_Masked_KeyNotShown', () => {
  const leaky = { version: 1, present: true, last4: '1234', key: 'sk-secret-1234' } as KeyHint;
  const masked = maskedKey(leaky);
  expect(masked).toBe('••••••••1234');
  expect(masked).not.toContain('sk-secret');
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
  expect(withoutUnbackedModel(current, { 'opencode-go': hint(true) })).toBeNull();
  expect(withoutUnbackedModel({ ...current, activeModel: null }, {})).toBeNull();
});

// D-4: an option value round-trips the provider and the model.
test('TestModelKey_Choice_Written_Parsed', () => {
  expect(modelKey({ provider: 'opencode-go', model: 'm1' })).toBe('opencode-go/m1');
  expect(parseModelKey('opencode-go/m1')).toEqual({ provider: 'opencode-go', model: 'm1' });
  expect(parseModelKey('opencode-go/m/1')).toEqual({ provider: 'opencode-go', model: 'm/1' });
  expect(parseModelKey('')).toBeNull();
  expect(parseModelKey('/m1')).toBeNull();
  expect(parseModelKey('nope/m1')).toBeNull();
});

// D-4: only the providers with a saved key and models contribute, in registry order.
test('TestMergedModels_Hints_Read_Groups', () => {
  const hints = { 'opencode-go': hint(true), 'opencode-zen': hint(false), gemini: hint(true) };
  const lists = { 'opencode-go': ['m1'], gemini: ['c1', 'c2'], 'opencode-zen': ['g1'] };
  expect(mergedModels(['opencode-go', 'opencode-zen', 'gemini'], hints, lists)).toEqual([
    { provider: 'opencode-go', models: ['m1'] },
    { provider: 'gemini', models: ['c1', 'c2'] },
  ]);
  expect(mergedModels(['opencode-go'], hints, {})).toEqual([]);
});

// D-4: the active model stays listed even when no saved key lists it.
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

// TR-32: a failed request settles without a rejection.
test('TestAttempted_FailedAction_Read_Settled', async () => {
  let ran = 0;
  await attempted(async () => {
    ran += 1;
  });
  await expect(
    attempted(async () => {
      throw new Error('failed');
    }),
  ).resolves.toBeUndefined();
  expect(ran).toBe(1);
});

// TR-21: a settings change keeps the record shape and the current values.
test('TestMergeSettings_Patch_Read_Merged', () => {
  expect(mergeSettings(null, { view: 'original' })).toEqual({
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

// TR-06: the key is written without surrounding whitespace.
test('TestKeyToWrite_Draft_Read_Trimmed', () => {
  expect(keyToWrite('  sk-secret-1234  ')).toBe('sk-secret-1234');
});

// FR-KEY-01, FR-KEY-05: saving a model writes the default provider and model pair.
test('TestWithDefaultModel_Model_Read_Default', () => {
  expect(withDefaultModel(null, 'opencode-go', 'm1')).toEqual({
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
    expect(withDefaultStyle(null, value).defaultStyle).toBe(expected);
  },
);

// FR-VIEW-03: the initial view is written and read back.
test('TestWithInitialView_View_Read_Initial', () => {
  const written = withInitialView(null, 'translation');
  expect(written.view).toBe('translation');
  expect(mergeSettings(written, {}).view).toBe('translation');
});

// FR-KEY-03: deleting the active key clears the default model.
test('TestWithoutModelOfDeletedKey_ActiveDeleted_Read_Cleared', () => {
  const active: ModelChoice = { provider: 'opencode-go', model: 'm1' };
  expect(withoutModelOfDeletedKey(active, 'opencode-go')).toEqual({ activeModel: null });
  expect(withoutModelOfDeletedKey(active, 'opencode-zen')).toBeNull();
  expect(withoutModelOfDeletedKey(null, 'opencode-go')).toBeNull();
});
