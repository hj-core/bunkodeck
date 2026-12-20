import { expect, test } from 'vitest';
import { PROVIDER_IDS } from './provider';

// FR-KEY-01: the first version lists the 3 providers in order.
test('TestProviderIDs_FirstVersion_Listed_InOrder', () => {
  expect(PROVIDER_IDS).toEqual(['opencode-go', 'opencode-zen', 'gemini']);
});
