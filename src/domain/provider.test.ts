import { expect, test } from 'vitest';
import { isProviderId, type ModelChoice, matchesModelChoice, PROVIDER_IDS } from './provider';

// FR-KEY-01: the first version lists the 3 providers in order.
test('TestProviderIDs_FirstVersion_Listed_InOrder', () => {
  expect(PROVIDER_IDS).toEqual(['opencode-go', 'opencode-zen', 'gemini']);
});

const cases: Array<[string, string, boolean]> = [
  ['OpenCodeGo', 'opencode-go', true],
  ['OpenCodeZen', 'opencode-zen', true],
  ['Gemini', 'gemini', true],
  ['Unknown', 'openai', false],
  ['Empty', '', false],
  ['Uppercase', 'Gemini', false],
];

// TR-22: a provider is one of the supported IDs.
test.each(cases)('TestIsProviderID_%s_Checked_MatchesSupportedList', (_case, value, expected) => {
  expect(isProviderId(value)).toBe(expected);
});

const modelChoiceCases: Array<[string, ModelChoice, ModelChoice, boolean]> = [
  [
    'Same',
    { provider: 'opencode-go', model: 'm1' },
    { provider: 'opencode-go', model: 'm1' },
    true,
  ],
  [
    'ProviderMismatch',
    { provider: 'opencode-go', model: 'm1' },
    { provider: 'gemini', model: 'm1' },
    false,
  ],
  [
    'ModelMismatch',
    { provider: 'opencode-go', model: 'm1' },
    { provider: 'opencode-go', model: 'm2' },
    false,
  ],
];

// TR-26: a checkpoint resumes only with the same provider and model.
test.each(modelChoiceCases)(
  'TestMatchesModelChoice_%s_Checked_MatchesExpected',
  (_case, left, right, expected) => {
    expect(matchesModelChoice(left, right)).toBe(expected);
  },
);
