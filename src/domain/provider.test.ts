import { expect, test } from 'vitest';
import { isProviderId, PROVIDER_IDS } from './provider';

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
test.each(cases)('TestIsProviderId_%s_Checked_MatchesSupportedList', (_case, value, expected) => {
  expect(isProviderId(value)).toBe(expected);
});
