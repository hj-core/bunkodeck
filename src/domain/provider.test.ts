import { expect, test } from 'vitest';
import {
  isKeyId,
  isProviderId,
  KEY_IDS,
  keyIdOf,
  type ModelChoice,
  matchesModelChoice,
  PROVIDER_IDS,
  providerIdsOfKey,
} from './provider';

// FR-KEY-01, FR-KEY-06: the first version lists the 3 providers.
test('TestProviderIDs_FirstVersion_Listed_SupportedProviders', () => {
  expect(new Set(PROVIDER_IDS)).toEqual(new Set(['opencode-go', 'opencode-zen', 'gemini']));
  expect(PROVIDER_IDS).toHaveLength(3);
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

// FR-KEY-01: the two key identities are listed.
test('TestKeyIDs_FirstVersion_Listed_KeyIds', () => {
  expect(new Set(KEY_IDS)).toEqual(new Set(['opencode', 'gemini']));
  expect(KEY_IDS).toHaveLength(2);
});

const keyIdCases: Array<[string, string, boolean]> = [
  ['OpenCode', 'opencode', true],
  ['Gemini', 'gemini', true],
  ['ProviderOpenCodeGo', 'opencode-go', false],
  ['ProviderOpenCodeZen', 'opencode-zen', false],
  ['Unknown', 'other', false],
];

// TR-22: a key identity is one of the supported key IDs.
test.each(keyIdCases)('TestIsKeyId_%s_Checked_MatchesSupportedList', (_case, value, expected) => {
  expect(isKeyId(value)).toBe(expected);
});

const keyIdOfCases: Array<
  [string, 'opencode-go' | 'opencode-zen' | 'gemini', 'opencode' | 'gemini']
> = [
  ['Go', 'opencode-go', 'opencode'],
  ['Zen', 'opencode-zen', 'opencode'],
  ['Gemini', 'gemini', 'gemini'],
];

// FR-KEY-06: both OpenCode providers map to the shared key, and Gemini to its own.
test.each(keyIdOfCases)('TestKeyIdOf_%s_Read_SharedKey', (_case, provider, expected) => {
  expect(keyIdOf(provider)).toBe(expected);
});

const providersOfKeyCases: Array<[string, 'opencode' | 'gemini', string[]]> = [
  ['OpenCode', 'opencode', ['opencode-go', 'opencode-zen']],
  ['Gemini', 'gemini', ['gemini']],
];

// FR-KEY-06: one key identity serves its providers as separate entries.
test.each(providersOfKeyCases)(
  'TestProviderIDsOfKey_%s_Read_Providers',
  (_case, keyId, expected) => {
    const providers = providerIdsOfKey(keyId);
    expect(new Set(providers)).toEqual(new Set(expected));
    expect(providers).toHaveLength(expected.length);
  },
);
