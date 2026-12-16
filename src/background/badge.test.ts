import { expect, test } from 'vitest';
import type { BadgeState } from '@/messaging/protocol';
import { badgeColor, badgeText } from './badge';

const cases: Array<[string, BadgeState, string, string]> = [
  ['Idle', 'idle', '', '#2563eb'],
  ['Running', 'running', '...', '#2563eb'],
  ['Stale', 'stale', '!', '#b45309'],
];

// TR-45: each badge state has its text.
test.each(cases)('TestBadgeText_%s_Computed_MatchesExpected', (_case, state, text) => {
  expect(badgeText(state)).toBe(text);
});

// TR-45: each badge state has its colour.
test.each(cases)('TestBadgeColor_%s_Computed_MatchesExpected', (_case, state, _text, colour) => {
  expect(badgeColor(state)).toBe(colour);
});
